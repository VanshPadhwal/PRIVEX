"""Background job runner.

One loop per API process, but only the process holding a PostgreSQL advisory lock runs jobs, so
several API replicas never process the same work twice. Each job runs in its own transaction and
must be idempotent (select by state, update with state predicates). Failures are logged and
recorded in ``job_runs``; the next tick simply retries.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from datetime import UTC, datetime

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db.session import get_sessionmaker

log = logging.getLogger("privex.jobs")

JOB_LOCK_KEY = 0x50524956  # "PRIV"

# name -> callable(db) returning the number of rows it changed. Registered in app.jobs.registry.
JobFn = Callable[[Session], int]


def run_jobs_once(jobs: dict[str, JobFn] | None = None) -> dict[str, int | str]:
    """Run every registered job once (used by the scheduler, the CLI and tests)."""
    from app.jobs.registry import JOBS
    from app.models import JobRun

    jobs = jobs if jobs is not None else JOBS
    results: dict[str, int | str] = {}
    maker = get_sessionmaker()
    with maker() as lock_db:
        got = lock_db.execute(text("SELECT pg_try_advisory_lock(:k)"), {"k": JOB_LOCK_KEY}).scalar()
        if not got:
            return {"skipped": "another instance holds the job lock"}
        try:
            for name, fn in jobs.items():
                with maker() as db:
                    run = JobRun(job=name)
                    db.add(run)
                    db.flush()
                    try:
                        changed = fn(db)
                        run.ok, run.changed = True, changed
                        results[name] = changed
                    except Exception as exc:  # noqa: BLE001 — one failing job must not stop the others
                        db.rollback()
                        log.exception("job failed", extra={"job": name})
                        db.add(JobRun(job=name, ok=False, error=type(exc).__name__, finished_at=datetime.now(UTC)))
                        results[name] = f"error: {type(exc).__name__}"
                        db.commit()
                        continue
                    run.finished_at = datetime.now(UTC)
                    db.commit()
        finally:
            lock_db.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": JOB_LOCK_KEY})
            lock_db.commit()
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
