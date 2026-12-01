"""Hash-chained, append-only audit log.

Each event's hash covers its canonical content and the previous event's hash. Appends are
serialised with a transaction-scoped advisory lock so the chain never forks. Callers commit the
surrounding transaction: the audit event and the change it describes succeed or fail together.

Limits (documented in docs/SECURITY_ARCHITECTURE.md): the chain makes tampering *evident*; it does
not stop someone with full database control from rewriting every event and recomputing the hashes.
Anchoring the latest hash outside the database (e.g. periodic export) closes that gap.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.logging import request_id_var
from app.db.session import require_org
from app.models import AuditEvent
from app.services.clock import business_now, utcnow

GENESIS = "0" * 64
AUDIT_LOCK_KEY = 0x41554454  # "AUDT"; combined with the organisation id (one chain per organisation)
HASHED_FIELDS_V1 = (
    "seq",
    "id",
    "ts",
    "effective_ts",
    "actor_id",
    "action",
    "employee_id",
    "resource",
    "database_id",
    "previous_state",
    "new_state",
    "details",
)
# Version 2 (multi-tenancy) also binds the event to its organisation and chain position.
HASHED_FIELDS_V2 = (*HASHED_FIELDS_V1, "org_id", "org_seq", "hash_version")
HASHED_FIELDS = HASHED_FIELDS_V1  # backwards-compatible name

# Keys that must never be written into an audit event, whatever a caller passes.
_FORBIDDEN_SUBSTRINGS = ("password", "secret", "token", "csrf")


def _iso(dt: datetime) -> str:
    # Normalise to UTC so the hash does not depend on the database session time zone.
    return dt.astimezone(UTC).isoformat(timespec="microseconds")


def _fields_for(version: int) -> tuple[str, ...]:
    return HASHED_FIELDS_V2 if version >= 2 else HASHED_FIELDS_V1


def canonical(fields: dict[str, object]) -> str:
    out: dict[str, object] = {}
    for k in _fields_for(int(fields.get("hash_version") or 1)):  # type: ignore[call-overload]
        v = fields.get(k)
        out[k] = _iso(v) if isinstance(v, datetime) else v
    return json.dumps(out, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def compute_hash(fields: dict[str, object], prev_hash: str) -> str:
    return hashlib.sha256((canonical(fields) + prev_hash).encode()).hexdigest()


def _clean(value: str) -> str:
    low = value.lower()
    if any(s in low for s in _FORBIDDEN_SUBSTRINGS) and ("=" in value or ":" in value):
        # Defensive: refuse to persist anything that looks like a credential assignment.
        return "[redacted]"
    return value[:4000]


def record(
    db: Session,
    *,
    action: str,
    actor_id: str,
    resource: str = "",
    employee_id: str | None = None,
    database_id: str | None = None,
    previous_state: str = "",
    new_state: str = "",
    details: str = "",
    ip: str | None = None,
    effective_ts: datetime | None = None,
) -> AuditEvent:
    """Append one event to the chain (inside the caller's transaction).

    ``ts`` is always the server's wall-clock time. ``effective_ts`` is the business time the event
    refers to (demo clock, or the original time of imported demo history).
    """
    org_id = require_org(db)
    db.execute(text("SELECT pg_advisory_xact_lock(:k, :o)"), {"k": AUDIT_LOCK_KEY, "o": org_id})
    last = db.execute(
        select(AuditEvent.seq, AuditEvent.org_seq, AuditEvent.hash)
        .where(AuditEvent.org_id == org_id)
        .order_by(AuditEvent.seq.desc())
        .limit(1)
    ).first()
    # Pre-tenancy events have no org_seq: their chain position is their global seq.
    org_seq = ((last.org_seq or last.seq) + 1) if last else 1
    prev = last.hash if last else GENESIS
    seq = db.execute(text("SELECT nextval('seq_audit_event')")).scalar_one()
    now = utcnow()
    fields: dict[str, object] = {
        "seq": seq,
        "id": f"EVT-{10000 + org_seq}",
        "ts": now,
        "effective_ts": effective_ts or business_now(db),
        "actor_id": actor_id,
        "action": action,
        "employee_id": employee_id,
        "resource": _clean(resource),
        "database_id": database_id,
        "previous_state": _clean(previous_state),
        "new_state": _clean(new_state),
        "details": _clean(details),
        "org_id": org_id,
        "org_seq": org_seq,
        "hash_version": 2,
    }
    ev = AuditEvent(**fields, ip=ip, request_id=request_id_var.get(), prev_hash=prev, hash=compute_hash(fields, prev))  # type: ignore[arg-type]
    db.add(ev)
    db.flush()
    return ev


@dataclass
class ChainReport:
    ok: bool
    events: int
    first_bad_seq: int | None
    reason: str | None
    head_hash: str | None


def verify_chain(db: Session, batch: int = 2000) -> ChainReport:
    """Recompute every hash of the current organisation's chain in order.

    Detects edits, deletions, insertions and reordering inside the chain. ``first_bad_seq`` is the
    global ``seq`` of the first bad event. Deleting the most recent events is only detectable
    against an externally anchored head hash (docs/BACKUP_RECOVERY.md).
    """
    org_id = require_org(db)
    prev = GENESIS
    position = 1
    count = 0
    last_seq = 0
    while True:
        rows = (
            db.execute(
                select(AuditEvent).where(AuditEvent.org_id == org_id, AuditEvent.seq > last_seq).order_by(AuditEvent.seq).limit(batch)
            )
            .scalars()
            .all()
        )
        if not rows:
            break
        for ev in rows:
            pos = ev.org_seq if ev.hash_version >= 2 else ev.seq
            if pos != position:
                return ChainReport(False, count, ev.seq, f"sequence gap: expected position {position}", None)
            if ev.prev_hash != prev:
                return ChainReport(False, count, ev.seq, "previous-hash link broken", None)
            fields = {k: getattr(ev, k) for k in _fields_for(ev.hash_version)}
            fields["hash_version"] = ev.hash_version
            if compute_hash(fields, prev) != ev.hash:
                return ChainReport(False, count, ev.seq, "event content does not match its hash", None)
            prev = ev.hash
            position += 1
            count += 1
            last_seq = ev.seq
    return ChainReport(True, count, None, None, prev if count else None)
