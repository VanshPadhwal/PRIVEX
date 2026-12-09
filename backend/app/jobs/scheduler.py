"""Background job runner.

One loop per API process, but only the process holding a PostgreSQL advisory lock runs jobs, so
several API replicas never process the same work twice. Each job runs once per organisation, in a
transaction bound to that tenant, and must be idempotent (select by state, update with state predicates). Failures are logged and
recorded in ``job_runs``; the next tick simply retries.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from datetime import UTC, datetime

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.db.session import get_engine, get_sessionmaker, set_tenant

log = logging.getLogger("privex.jobs")

JOB_LOCK_KEY = 0x50524956  # "PRIV"

# name -> callable(db) returning the number of rows it changed. Registered in app.jobs.registry.
JobFn = Callable[[Session], int]


def run_jobs_once(jobs: dict[str, JobFn] | None = None) -> dict[str, int | str]:
    """Run every registered job once (used by the scheduler, the CLI and tests)."""
    from app.jobs.registry import JOBS
    from app.models import JobRun, Organization

    jobs = jobs if jobs is not None else JOBS
    results: dict[str, int | str] = {}
    maker = get_sessionmaker()
    # The session-level advisory lock lives on one dedicated autocommit connection, so it is held
    # for the whole run without keeping a transaction open (idle_in_transaction timeout).
    with get_engine().connect().execution_options(isolation_level="AUTOCOMMIT") as lock_conn:
        got = lock_conn.execute(text("SELECT pg_try_advisory_lock(:k)"), {"k": JOB_LOCK_KEY}).scalar()
        if not got:
            return {"skipped": "another instance holds the job lock"}
        try:
            org_ids = list(lock_conn.execute(select(Organization.id).order_by(Organization.id)).scalars())
            for name, fn in jobs.items():
                total = 0
                errors: list[str] = []
                # Each organisation is processed in its own tenant-bound transaction, so a job can
                # only see and change that organisation's rows (Row-Level Security), one
                # organisation's failure does not affect the others, and the run is recorded in
                # that organisation's own (row-level secured) job history.
                for org_id in org_ids:
                    started = datetime.now(UTC)
                    ok, changed, error = True, 0, None
                    with maker() as db:
                        set_tenant(db, org_id)
                        try:
                            changed = fn(db)
                            db.commit()
                        except Exception as exc:  # noqa: BLE001 - one failing job must not stop the others
                            db.rollback()
                            log.exception("job failed", extra={"job": name, "org_id": org_id})
                            ok, error = False, type(exc).__name__
                            errors.append(f"org {org_id}: {error}")
                        db.add(
                            JobRun(
                                org_id=org_id,
                                job=name,
                                started_at=started,
                                finished_at=datetime.now(UTC),
                                ok=ok,
                                changed=changed,
                                error=error,
                            )
                        )
                        db.commit()
                    total += changed
                results[name] = total if not errors else "error: " + "; ".join(errors)
        finally:
            lock_conn.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": JOB_LOCK_KEY})
    return results


class Scheduler:
    def __init__(self, interval_seconds: int):
        self.interval = interval_seconds
        self._task: asyncio.Task[None] | None = None
        self._stop = asyncio.Event()

    def start(self) -> None:
        self._task = asyncio.create_task(self._loop(), name="privex-jobs")

    async def stop(self) -> None:
        self._stop.set()
        if self._task:
            await self._task

    async def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                results = await asyncio.to_thread(run_jobs_once)
                if any(v for v in results.values()):
                    log.info("jobs ran", extra={"results": results})
            except Exception:  # noqa: BLE001
                log.exception("job tick failed")
            try:
                await asyncio.wait_for(self._stop.wait(), timeout=self.interval)
            except TimeoutError:
                pass
