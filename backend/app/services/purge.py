"""Permanent removal of an organisation's data after its retention period (platform operator only).

This is the one place where audit events are deleted, so it is deliberately hard to reach:

- it runs only from the CLI (``privex org purge``), never from an HTTP request;
- it needs the owner (migration) database account, because the API's runtime role cannot delete
  audit events at all;
- the organisation must have requested deletion and its ``retention_until`` must have passed;
- the operator must type the workspace address to confirm.

The append-only trigger is disabled and re-enabled inside the same transaction, so no other
session can ever observe it disabled, and a failure rolls everything back.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

from sqlalchemy import create_engine, text

from app.services.clock import utcnow

log = logging.getLogger("privex.purge")

# Reference cycles that must be broken before rows can be deleted.
_CYCLES = (
    "UPDATE departments SET head_id = NULL WHERE org_id = :o",
    "UPDATE access_grants SET request_id = NULL, emergency_id = NULL WHERE org_id = :o",
    "UPDATE access_requests SET grant_id = NULL WHERE org_id = :o",
)


@dataclass
class PurgeResult:
    org_id: int
    slug: str
    rows: dict[str, int]


def purge_organization(owner_url: str, slug: str, *, confirm: str, now=None) -> PurgeResult:  # type: ignore[no-untyped-def]
    import app.models  # noqa: F401 - populate metadata
    from app.db.base import Base

    if confirm != slug:
        raise ValueError("Confirmation does not match the workspace address.")
    now = now or utcnow()
    eng = create_engine(owner_url, hide_parameters=True)
    try:
        with eng.begin() as c:
            org = c.execute(text("SELECT id, status, retention_until FROM organizations WHERE slug = :s FOR UPDATE"), {"s": slug}).first()
            if not org:
                raise ValueError("No such organisation.")
            if org.status != "pending_deletion":
                raise ValueError("The organisation has not requested deletion.")
            if org.retention_until is None or org.retention_until > now:
                raise ValueError(f"The retention period runs until {org.retention_until}; data cannot be purged before then.")
            for stmt in _CYCLES:
                c.execute(text(stmt), {"o": org.id})
            c.execute(text("ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update"))
            rows: dict[str, int] = {}
            for table in reversed(Base.metadata.sorted_tables):
                if "org_id" in table.c and table.name != "organizations":
                    rows[table.name] = c.execute(table.delete().where(table.c.org_id == org.id)).rowcount or 0
            c.execute(text("ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update"))
            c.execute(text("DELETE FROM organizations WHERE id = :o"), {"o": org.id})
        log.warning("organisation purged", extra={"org_id": org.id, "rows": sum(rows.values())})
        return PurgeResult(org.id, slug, rows)
    finally:
        eng.dispose()
