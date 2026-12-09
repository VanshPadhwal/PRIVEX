"""Connector management and controlled permission changes on governed databases.

A PRIVEX grant is only a record until a connector operation is executed. Operations move through
explicit, separately audited steps:

    planned (SQL generated + previewed) → approved (by the data owner or an administrator, never the
    requester) → executed (explicit confirmation; high-risk operations need a typed confirmation) →
    verified (privileges read back from the target catalogue) | failed

Only the PostgreSQL adapter is implemented; other engines report ``Unsupported``.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters.base import CAPABILITIES, AdapterError, ConnectionConfig, PermissionSpec, Unsupported
from app.adapters.postgres import PostgresAdapter
from app.core.crypto import decrypt, encrypt
from app.core.errors import Conflict, Forbidden, NotFound, PolicyViolation
from app.core.netguard import DestinationError
from app.db.session import require_org
from app.models import AccessGrant, ApprovalRecord, ConnectorOperation, DatabaseAsset, DbConnection, Organization
from app.services import audit, destinations
from app.services.authz import Principal, require_permission
from app.services.clock import utcnow
from app.services.common import ADMINS, notify, owners_of
from app.services.destinations import DestinationRefused

ADAPTERS = {"PostgreSQL": PostgresAdapter()}


def adapter_for(engine: str) -> PostgresAdapter:
    a = ADAPTERS.get(engine)
    if not a:
        raise Unsupported(f"No adapter is implemented for {engine}. Status: {CAPABILITIES.get(engine, {}).get('status', 'unknown')}.")
    return a


def _connect_cfg(db: Session, conn: DbConnection, *, actor: str, purpose: str, ip: str | None = None) -> ConnectionConfig:
    """Vet the destination for this attempt (organisation approval, fresh DNS, hard blocks), audit
    the attempt, and return settings pinned to the vetted IP. The host name is kept for TLS
    certificate and hostname verification (libpq: ``host`` + ``hostaddr``)."""
    try:
        v = destinations.vet(db, engine=conn.adapter, host=conn.host, port=conn.port)
    except DestinationError as exc:
        audit.record(
            db,
            action="DB_CONNECTION_ATTEMPT",
            actor_id=actor,
            resource=f"connection {conn.id} ({purpose})",
            database_id=conn.database_id,
            new_state="refused",
            details=f"{exc.code}: {exc}"[:1000],
            ip=ip,
        )
        db.commit()
        raise DestinationRefused(exc) from None
    audit.record(
        db,
        action="DB_CONNECTION_ATTEMPT",
        actor_id=actor,
        resource=f"connection {conn.id} ({purpose})",
        database_id=conn.database_id,
        new_state="allowed",
        details=f"{conn.host}:{conn.port} -> {v.ip} (destination #{v.destination_id}; resolved {', '.join(v.resolved)})",
        ip=ip,
    )
    return ConnectionConfig(conn.host, conn.port, conn.dbname, conn.username, decrypt(conn.secret_ciphertext), conn.ssl_mode, hostaddr=v.ip)


def _guard_target(db: Session, p: Principal, host: str, port: int, database_id: str | None) -> None:
    """Refuse (and audit) hard-blocked or unresolvable targets when a connection is saved.
    Organisation approval is checked on every connection attempt."""
    try:
        destinations.check_storable(host, port)
    except DestinationError as exc:
        audit.record(
            db,
            action="DB_CONNECTION_TARGET_REFUSED",
            actor_id=p.employee_id,
            resource=f"{host}:{port}",
            database_id=database_id,
            details=f"{exc.code}: {exc}",
        )
        db.commit()
        raise DestinationRefused(exc) from None


def connection_out(c: DbConnection) -> dict[str, Any]:
    return {
        "id": c.id,
        "databaseId": c.database_id,
        "adapter": c.adapter,
        "host": c.host,
        "port": c.port,
        "dbname": c.dbname,
        "username": c.username,
        "sslMode": c.ssl_mode,
        "mode": c.mode,
        "status": c.status,
        "lastTestedAt": c.last_tested_at.isoformat() if c.last_tested_at else None,
        "lastError": c.last_error,
        "serverVersion": c.server_version,
        "hasSecret": bool(c.secret_ciphertext),
    }


def _get(db: Session, connection_id: int) -> DbConnection:
    c = db.get(DbConnection, connection_id)
    if not c:
        raise NotFound("Connection not found.")
    return c


def create_connection(
    db: Session,
    p: Principal,
    *,
    database_id: str,
    host: str,
    port: int,
    dbname: str,
    username: str,
    password: str,
    ssl_mode: str,
    mode: str,
) -> DbConnection:
    require_permission(p, "connectors.manage", "Only database administrators and governance administrators can manage connections.")
    asset = db.get(DatabaseAsset, database_id)
    if not asset:
        raise NotFound("Unknown database.")
    if asset.engine not in ADAPTERS:
        raise PolicyViolation(f"{asset.engine} connections are not supported yet (only PostgreSQL is implemented).")
    if db.scalar(select(DbConnection.id).where(DbConnection.database_id == database_id)):
        raise Conflict("This database already has a connection; update it instead.")
    _guard_target(db, p, host, port, database_id)
    org = db.get(Organization, require_org(db))
    if org and org.max_connections is not None:
        if (db.scalar(select(func.count()).select_from(DbConnection)) or 0) >= org.max_connections:
            raise PolicyViolation(f"Your plan allows {org.max_connections} database connections.", code="plan_limit")
    c = DbConnection(
        database_id=database_id,
        adapter=asset.engine,
        host=host,
        port=port,
        dbname=dbname,
        username=username,
        secret_ciphertext=encrypt(password),
        ssl_mode=ssl_mode,
        mode=mode,
        status="untested",
        created_by=p.employee_id,
    )
    db.add(c)
    db.flush()
    audit.record(
        db,
        action="DB_CONNECTION_CREATED",
        actor_id=p.employee_id,
        resource=f"{asset.name} ({host}:{port}/{dbname})",
        database_id=database_id,
        new_state=f"mode={mode}, user={username}",
        details="Connector configured. Secret stored encrypted (not logged).",
    )
    db.commit()
    return c


def update_connection(
    db: Session,
    p: Principal,
    connection_id: int,
    *,
    password: str | None,
    mode: str | None,
    disabled: bool | None,
    target: dict[str, Any] | None = None,
) -> DbConnection:
    require_permission(p, "connectors.manage", "Only database administrators and governance administrators can manage connections.")
    c = _get(db, connection_id)
    changes = []
    if target:
        moved = {k: v for k, v in target.items() if v is not None and getattr(c, k) != v}
        if "host" in moved or "port" in moved:
            _guard_target(db, p, moved.get("host", c.host), moved.get("port", c.port), c.database_id)
        if moved:
            changes.append("target " + ", ".join(f"{k} {getattr(c, k)} → {v}" for k, v in moved.items()))
            for k, v in moved.items():
                setattr(c, k, v)
            c.status, c.last_error, c.server_version = "untested", None, None
            # A different server must be re-tested and changes re-allowed explicitly.
            if c.mode == "managed" and mode != "managed":
                c.mode = "read_only"
                changes.append("mode managed → read_only (target changed)")
    if password:
        c.secret_ciphertext, c.status = encrypt(password), "untested"
        changes.append("secret rotated")
    if mode and mode != c.mode:
        changes.append(f"mode {c.mode} → {mode}")
        c.mode = mode
    if disabled is not None:
        c.status = "disabled" if disabled else "untested"
        changes.append("disabled" if disabled else "re-enabled")
    audit.record(
        db,
        action="DB_CONNECTION_UPDATED",
        actor_id=p.employee_id,
        resource=f"connection {c.id}",
        database_id=c.database_id,
        new_state="; ".join(changes) or "no change",
    )
    db.commit()
    return c


def test_connection(db: Session, p: Principal, connection_id: int) -> dict[str, Any]:
    c = _get(db, connection_id)
    if not (p.has("connectors.manage") or c.database_id in p.owned_db_ids):
        raise Forbidden("Only administrators and the data owner can test this connection.")
    if c.status == "disabled":
        raise PolicyViolation("The connection is disabled.")
    cfg = _connect_cfg(db, c, actor=p.employee_id, purpose="test")
    r = adapter_for(c.adapter).test_connection(cfg)
    c.last_tested_at, c.status, c.last_error, c.server_version = utcnow(), "ok" if r.ok else "failed", r.error, r.server_version
    audit.record(
        db,
        action="DB_CONNECTION_TESTED",
        actor_id=p.employee_id,
        resource=f"connection {c.id}",
        database_id=c.database_id,
        new_state="ok" if r.ok else "failed",
        details=(r.error or "") + (" Warnings: " + " ".join(r.warnings) if r.warnings else ""),
    )
    db.commit()
    return {
        "ok": r.ok,
        "serverVersion": r.server_version,
        "currentUser": r.current_user,
        "isSuperuser": r.is_superuser,
        "warnings": r.warnings,
        "error": r.error,
    }


def discover(db: Session, p: Principal, connection_id: int) -> dict[str, Any]:
    c = _get(db, connection_id)
    if not (p.has("connectors.manage") or c.database_id in p.owned_db_ids):
        raise Forbidden("Only administrators and the data owner can run discovery.")
    try:
        data = adapter_for(c.adapter).discover(_connect_cfg(db, c, actor=p.employee_id, purpose="discover"))
    except AdapterError as exc:
        audit.record(
            db,
            action="DB_DISCOVERY_FAILED",
            actor_id=p.employee_id,
            resource=f"connection {c.id}",
            database_id=c.database_id,
            details=str(exc),
        )
        db.commit()
        raise PolicyViolation(str(exc), code="connector_error") from None
    audit.record(
        db,
        action="DB_DISCOVERY_RUN",
        actor_id=p.employee_id,
        resource=f"connection {c.id}",
        database_id=c.database_id,
        new_state=f"{len(data['tables'])} tables, {len(data['roles'])} roles, {len(data['tableGrants'])} table grants",
        details="Read-only permission discovery.",
    )
    db.commit()
    return data


# ---------------------------------------------------------------- operations


def operation_out(o: ConnectorOperation) -> dict[str, Any]:
    def iso(d):  # type: ignore[no-untyped-def]
        return d.isoformat() if d else None

    return {
        "id": o.id,
        "connectionId": o.connection_id,
        "grantId": o.grant_id,
        "kind": o.kind,
        "targetRole": o.target_role,
        "spec": o.spec,
        "statements": o.statements,
        "highRisk": o.high_risk,
        "status": o.status,
        "requestedBy": o.requested_by,
        "approvedBy": o.approved_by,
        "approvedAt": iso(o.approved_at),
        "executedBy": o.executed_by,
        "executedAt": iso(o.executed_at),
        "verifiedAt": iso(o.verified_at),
        "result": o.result,
        "error": o.error,
    }


def _op(db: Session, op_id: int) -> ConnectorOperation:
    o = db.scalar(select(ConnectorOperation).where(ConnectorOperation.id == op_id).with_for_update())
    if not o:
        raise NotFound("Operation not found.")
    return o


def plan_operation(db: Session, p: Principal, *, grant_id: str, kind: str, target_role: str) -> ConnectorOperation:
    g = db.get(AccessGrant, grant_id)
    if not g:
        raise NotFound("Grant not found.")
    if not (p.has("connectors.manage") or g.database_id in p.owned_db_ids):
        raise Forbidden("Only administrators and the data owner can plan database changes.")
    if kind == "grant" and g.status != "active":
        raise PolicyViolation("Only active PRIVEX grants can be applied to the database.")
    if kind == "revoke" and g.status == "active":
        raise PolicyViolation("Revoke the grant in PRIVEX first; the connector then removes it from the database.")
    c = db.scalar(select(DbConnection).where(DbConnection.database_id == g.database_id))
    if not c:
        raise PolicyViolation("No connector is configured for this database.")
    if c.status == "disabled":
        raise PolicyViolation("The connector is disabled.")
    spec = PermissionSpec(role=target_role, privileges=list(g.privileges), schema=g.schema_name, table=g.table_name)
    try:
        plan = adapter_for(c.adapter).plan(_connect_cfg(db, c, actor=p.employee_id, purpose="plan"), kind, spec)
    except AdapterError as exc:
        raise PolicyViolation(str(exc), code="connector_error") from None
    o = ConnectorOperation(
        connection_id=c.id,
        grant_id=g.id,
        kind=kind,
        target_role=target_role,
        spec={
            "privileges": spec.privileges,
            "schema": spec.schema,
            "table": spec.table,
            "unsupported": plan.unsupported,
            "notes": plan.notes,
        },
        statements=plan.statements,
        high_risk=plan.high_risk,
        status="planned",
        requested_by=p.employee_id,
    )
    db.add(o)
    db.flush()
    audit.record(
        db,
        action="DB_OPERATION_PLANNED",
        actor_id=p.employee_id,
        resource=f"{g.id} → role {target_role}",
        database_id=g.database_id,
        new_state=f"{kind}: {len(plan.statements)} statement(s){' · HIGH RISK' if plan.high_risk else ''}",
        details=" ; ".join(plan.statements)[:3000],
    )
    notify(
        db,
        [*owners_of(db, g.database_id), ADMINS],
        title="Database change awaiting approval",
        body=f"{kind.title()} for {g.id} on role {target_role}: {len(plan.statements)} statement(s).",
        severity="warning",
        link="/databases",
    )
    db.commit()
    return o


def decide_operation(db: Session, p: Principal, op_id: int, *, approve: bool, comment: str) -> ConnectorOperation:
    o = _op(db, op_id)
    if o.status != "planned":
        raise Conflict(f"Operation {o.id} is {o.status}.", code="already_decided")
    c = db.get(DbConnection, o.connection_id)
    if o.requested_by == p.employee_id:
        raise Forbidden("You cannot approve a database change you requested.")
    if not (p.has("connectors.execute") or c.database_id in p.owned_db_ids):
        raise Forbidden("Only the data owner or a database/governance administrator can approve database changes.")
    o.status = "approved" if approve else "rejected"
    o.approved_by, o.approved_at = p.employee_id, utcnow()
    db.add(
        ApprovalRecord(
            subject_type="connector_operation", subject_id=str(o.id), decision=o.status, decided_by=p.employee_id, comment=comment or None
        )
    )
    audit.record(
        db,
        action="DB_OPERATION_APPROVED" if approve else "DB_OPERATION_REJECTED",
        actor_id=p.employee_id,
        resource=f"operation {o.id}",
        database_id=c.database_id,
        previous_state="planned",
        new_state=o.status,
        details=comment or "",
    )
    db.commit()
    return o


def execute_operation(db: Session, p: Principal, op_id: int, *, confirm: bool, confirm_text: str | None) -> ConnectorOperation:
    o = _op(db, op_id)
    c = db.get(DbConnection, o.connection_id)
    if not (p.has("connectors.execute") or c.database_id in p.owned_db_ids):
        raise Forbidden("Only the data owner or a database/governance administrator can execute database changes.")
    if o.status != "approved":
        raise Conflict(f"Operation {o.id} must be approved before execution (status: {o.status}).")
    if c.mode != "managed":
        raise PolicyViolation(
            "This connection is read-only. An administrator must switch it to managed mode before PRIVEX may change permissions."
        )
    if not confirm:
        raise PolicyViolation("Explicit confirmation is required to change permissions on a real database.")
    if o.high_risk and (confirm_text or "").strip() != f"EXECUTE {o.id}":
        raise PolicyViolation(f"High-risk operation: type “EXECUTE {o.id}” to confirm.")
    spec = PermissionSpec(o.target_role, list(o.spec["privileges"]), o.spec.get("schema"), o.spec.get("table"))
    adapter = adapter_for(c.adapter)
    cfg = _connect_cfg(db, c, actor=p.employee_id, purpose="execute")
    o.status, o.executed_by, o.executed_at = "executing", p.employee_id, utcnow()
    db.flush()
    try:
        result = adapter.execute(cfg, o.kind, spec)
    except AdapterError as exc:
        o.status, o.error = "failed", str(exc)
        audit.record(
            db,
            action="DB_OPERATION_FAILED",
            actor_id=p.employee_id,
            resource=f"operation {o.id}",
            database_id=c.database_id,
            previous_state="approved",
            new_state="failed",
            details=str(exc),
        )
        db.commit()
        return o
    audit.record(
        db,
        action="DB_OPERATION_EXECUTED",
        actor_id=p.employee_id,
        resource=f"operation {o.id}",
        database_id=c.database_id,
        previous_state="approved",
        new_state="executed",
        details=f"{result['statementsExecuted']} statement(s) committed on the target database.",
    )
    check = adapter.verify(cfg, o.kind, spec)
    o.result = {**result, "verification": check}
    if check["ok"]:
        o.status, o.verified_at = "verified", utcnow()
    else:
        o.status, o.error = "failed", "Executed, but verification did not find the expected privileges."
    audit.record(
        db,
        action="DB_OPERATION_VERIFIED" if check["ok"] else "DB_OPERATION_VERIFY_FAILED",
        actor_id="system",
        resource=f"operation {o.id}",
        database_id=c.database_id,
        previous_state="executed",
        new_state=o.status,
        details=f"{sum(1 for x in check['checks'] if x['present'] == (o.kind == 'grant'))}/{len(check['checks'])} checks as expected.",
    )
    db.commit()
    return o


def reverify(db: Session, p: Principal, op_id: int) -> dict[str, Any]:
    o = _op(db, op_id)
    c = db.get(DbConnection, o.connection_id)
    if not (p.has("connectors.execute") or c.database_id in p.owned_db_ids):
        raise Forbidden("Not allowed.")
    if o.status not in ("verified", "failed", "executed"):
        raise Conflict("Only executed operations can be verified.")
    spec = PermissionSpec(o.target_role, list(o.spec["privileges"]), o.spec.get("schema"), o.spec.get("table"))
    try:
        check = adapter_for(c.adapter).verify(_connect_cfg(db, c, actor=p.employee_id, purpose="verify"), o.kind, spec)
    except AdapterError as exc:
        raise PolicyViolation(str(exc), code="connector_error") from None
    audit.record(
        db,
        action="DB_OPERATION_REVERIFIED",
        actor_id=p.employee_id,
        resource=f"operation {o.id}",
        database_id=c.database_id,
        new_state="match" if check["ok"] else "drift detected",
    )
    db.commit()
    return check


# ---------------------------------------------------------------- automatic revocation on expiry

AUTO_APPROVER = "policy:expiry"  # recorded as approver of system-initiated expiry revocations
RETRY_AFTER = timedelta(minutes=15)


def _applied_grant_op(db: Session, grant_id: str) -> ConnectorOperation | None:
    """The verified operation that applied this grant to the database, if any."""
    return db.scalar(
        select(ConnectorOperation)
        .where(ConnectorOperation.grant_id == grant_id, ConnectorOperation.kind == "grant", ConnectorOperation.status == "verified")
        .order_by(ConnectorOperation.id.desc())
        .limit(1)
    )


# Grant states after which the database privilege must go as well.
ENDED_STATUSES = ("expired", "revoked")


def expired_still_applied(db: Session) -> list[tuple[AccessGrant, ConnectorOperation, ConnectorOperation | None]]:
    """Grants that ended in PRIVEX (expired, or revoked: manually, by the Leaver workflow, a review
    or a remediation) but were applied to a database and have no verified revocation since.

    Returns (grant, applying operation, latest revoke operation or None).
    """
    out = []
    for g in db.scalars(select(AccessGrant).where(AccessGrant.status.in_(ENDED_STATUSES))):
        applied = _applied_grant_op(db, g.id)
        if not applied:
            continue
        last_revoke = db.scalar(
            select(ConnectorOperation)
            .where(ConnectorOperation.grant_id == g.id, ConnectorOperation.kind == "revoke", ConnectorOperation.id > applied.id)
            .order_by(ConnectorOperation.id.desc())
            .limit(1)
        )
        if last_revoke and last_revoke.status == "verified":
            continue
        out.append((g, applied, last_revoke))
    return out


def revoke_expired_grants(db: Session) -> int:
    """Background job: remove ended grants (expired or revoked in PRIVEX) from managed databases
    and verify the removal.

    Removing a grant that has ended only reduces access, so it is pre-authorised by the
    organisation's ``auto_revoke_on_expiry`` policy (on by default; it covers revoked grants too).
    A grant revoked in PRIVEX (manually, Leaver workflow, review or remediation) therefore no
    longer stays usable in the database until someone runs a revoke operation. It is recorded as a connector
    operation requested by ``system`` and approved by ``policy:expiry``, with the same execution
    and verification as a manual revoke. A failure leaves a ``failed`` operation, a critical
    notification to the data owners and administrators, and a ``revocation_failed`` risk finding
    (raised by the risk engine) that stays open until the privilege is verifiably gone. Failed
    attempts are retried after 15 minutes; a human-planned revoke in progress is left alone.
    """
    from app.services.tenancy import org_settings

    org = db.get(Organization, require_org(db))
    if not org or not org_settings(org).auto_revoke_on_expiry:
        return 0
    changed = 0
    now = utcnow()
    for g, applied, last in expired_still_applied(db):
        if last and last.status in ("planned", "approved", "executing"):
            continue  # someone is already handling it
        if last and last.status == "failed" and last.updated_at and now - last.updated_at < RETRY_AFTER:
            continue
        c = db.get(DbConnection, applied.connection_id)
        if not c or c.status == "disabled" or c.mode != "managed":
            _revocation_alert(db, g, "the connection is disabled or read-only", dedupe=f"auto-revoke-blocked:{g.id}")
            continue
        spec = PermissionSpec(applied.target_role, list(applied.spec["privileges"]), applied.spec.get("schema"), applied.spec.get("table"))
        adapter = adapter_for(c.adapter)
        try:
            cfg = _connect_cfg(db, c, actor="system", purpose="automatic revocation")
            plan = adapter.plan(cfg, "revoke", spec)
        except (AdapterError, DestinationRefused) as exc:
            _revocation_alert(db, g, str(exc), dedupe=f"auto-revoke-failed:{g.id}")
            continue
        o = ConnectorOperation(
            connection_id=c.id,
            grant_id=g.id,
            kind="revoke",
            target_role=applied.target_role,
            spec={
                "privileges": spec.privileges,
                "schema": spec.schema,
                "table": spec.table,
                "unsupported": plan.unsupported,
                "notes": [*plan.notes, "Automatic revocation after expiry (organisation policy)."],
            },
            statements=plan.statements,
            high_risk=plan.high_risk,
            status="approved",
            requested_by="system",
            approved_by=AUTO_APPROVER,
            approved_at=now,
            executed_by="system",
            executed_at=now,
        )
        db.add(o)
        db.flush()
        db.add(
            ApprovalRecord(
                subject_type="connector_operation",
                subject_id=str(o.id),
                decision="approved",
                decided_by=AUTO_APPROVER,
                details=f"Pre-authorised: grant {g.id} expired and auto_revoke_on_expiry is on.",
            )
        )
        changed += 1
        try:
            adapter.execute(cfg, "revoke", spec)
            check = adapter.verify(cfg, "revoke", spec)
        except AdapterError as exc:
            o.status, o.error = "failed", str(exc)
            audit.record(
                db,
                action="DB_AUTO_REVOKE_FAILED",
                actor_id="system",
                resource=f"operation {o.id} ({g.id})",
                database_id=g.database_id,
                previous_state="expired in PRIVEX",
                new_state="still in database",
                details=str(exc),
            )
            _revocation_alert(db, g, str(exc), dedupe=f"auto-revoke-failed:{g.id}")
            continue
        o.result = {"verification": check}
        if check["ok"]:
            o.status, o.verified_at = "verified", utcnow()
            audit.record(
                db,
                action="DB_AUTO_REVOKED",
                actor_id="system",
                resource=f"operation {o.id} ({g.id})",
                database_id=g.database_id,
                previous_state=f"{', '.join(spec.privileges)} for role {spec.role}",
                new_state="revoked and verified absent",
                details=f"Grant {g.id} {g.status}; {len(plan.statements)} statement(s) executed and verified.",
            )
        else:
            o.status, o.error = "failed", "Revoke executed, but the privilege is still present."
            audit.record(
                db,
                action="DB_AUTO_REVOKE_FAILED",
                actor_id="system",
                resource=f"operation {o.id} ({g.id})",
                database_id=g.database_id,
                new_state="still in database",
                details=o.error,
            )
            _revocation_alert(db, g, o.error, dedupe=f"auto-revoke-failed:{g.id}")
    return changed


def _revocation_alert(db: Session, g: AccessGrant, reason: str, *, dedupe: str) -> None:
    notify(
        db,
        [*owners_of(db, g.database_id), ADMINS],
        title="Ended access could not be removed from the database",
        body=f"Grant {g.id} ended in PRIVEX ({g.status}) but its database privilege is still present: {reason[:300]}",
        severity="critical",
        link="/connectors",
        dedupe_key=dedupe,
    )
