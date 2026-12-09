"""Organisation-scoped approval of connector destinations (strict mode).

Every connector connection must match an **approved** destination of the connection's own
organisation, for the same engine and port:

* ``hostname`` + port: exact normalised name. Public answers are accepted; private answers must
  each also be covered by an approved private ``ip``/``cidr`` of the organisation (same engine and
  port) and lie in the operator's private ceiling. Mixed public/private answers are refused.
* ``ip`` + port: exact address (public, or private inside the ceiling).
* ``cidr`` + port: private networks only, at most /16 (IPv4) or /48 (IPv6), inside the ceiling.

Hard-blocked addresses (``app/core/netguard.py``) are refused before any approval is considered,
and cannot be requested. Requests and decisions are made by different people; decisions need
``org.manage``. Every step and every connection attempt is written to the tenant's audit chain.
"""

from __future__ import annotations

import ipaddress
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import netguard
from app.core.errors import Conflict, Forbidden, NotFound, PolicyViolation
from app.core.netguard import DestinationError
from app.db.session import require_org
from app.models import ConnectorDestination, DbConnection
from app.services import audit
from app.services.authz import Principal
from app.services.clock import utcnow

ENGINES = ("PostgreSQL", "MySQL", "SQL Server", "Oracle", "MongoDB")
MIN_PREFIX = {4: 16, 6: 48}
MIGRATION_REQUESTER = "system:migration"


class DestinationRefused(PolicyViolation):
    """API error (422) for an unusable destination; ``details`` explains why."""

    def __init__(self, err: DestinationError):
        super().__init__(str(err), code=err.code)
        self.details = [{"field": k, "message": str(v)} for k, v in err.details.items()]


@dataclass(frozen=True)
class Vetted:
    ip: str
    destination_id: int
    resolved: tuple[str, ...]


def destination_out(d: ConnectorDestination) -> dict[str, Any]:
    return {
        "id": d.id,
        "engine": d.engine,
        "kind": d.kind,
        "value": d.value,
        "port": d.port,
        "status": d.status,
        "justification": d.justification,
        "requestedBy": d.requested_by,
        "requestedAt": d.requested_at.isoformat() if d.requested_at else None,
        "decidedBy": d.decided_by,
        "decidedAt": d.decided_at.isoformat() if d.decided_at else None,
        "decisionComment": d.decision_comment,
        "revokedBy": d.revoked_by,
        "revokedAt": d.revoked_at.isoformat() if d.revoked_at else None,
    }


# ---------------------------------------------------------------- validation of requests


def _normalise_request(engine: str, kind: str, value: str, port: int) -> str:
    if engine not in ENGINES:
        raise PolicyViolation("Unknown database engine.", code="approval_scope_invalid")
    if not 1 <= port <= 65535:
        raise PolicyViolation("Port must be between 1 and 65535.", code="approval_scope_invalid")
    if kind == "hostname":
        try:
            host = netguard.normalise_host(value)
        except DestinationError as e:
            raise DestinationRefused(e) from None
        if netguard.literal_ip(host) is not None:
            raise PolicyViolation("An IP address must be requested as kind 'ip'.", code="approval_scope_invalid")
        return host
    if kind == "ip":
        try:
            addr = netguard.to_ip(value)
        except ValueError:
            raise PolicyViolation("Not a valid IP address.", code="approval_scope_invalid") from None
        reason = netguard.block_reason(addr, port)
        if reason:
            raise DestinationRefused(DestinationError("destination_blocked", f"{addr} cannot be approved ({reason}).", category=reason))
        if netguard.is_private(addr) and not netguard.in_private_ceiling(addr):
            raise PolicyViolation(
                "This private address is outside the networks the PRIVEX operator allows for customer databases.",
                code="approval_scope_invalid",
            )
        return str(addr)
    if kind == "cidr":
        try:
            net = ipaddress.ip_network(value, strict=False)
        except ValueError:
            raise PolicyViolation("Not a valid network (CIDR).", code="approval_scope_invalid") from None
        if net.prefixlen < MIN_PREFIX[net.version]:
            raise PolicyViolation(f"Network too broad: at most /{MIN_PREFIX[net.version]} may be approved.", code="approval_scope_invalid")
        first, last = net.network_address, net.broadcast_address
        if not (netguard.is_private(first) and netguard.is_private(last)) or any(netguard.block_reason(a, port) for a in (first, last)):
            raise PolicyViolation("CIDR approvals are only for private customer networks.", code="approval_scope_invalid")
        if not netguard.network_in_private_ceiling(net):
            raise PolicyViolation(
                "This network is outside the networks the PRIVEX operator allows for customer databases.", code="approval_scope_invalid"
            )
        return str(net)
    raise PolicyViolation("Kind must be hostname, ip or cidr.", code="approval_scope_invalid")


# ---------------------------------------------------------------- lifecycle


def request(
    db: Session, p: Principal, *, engine: str, kind: str, value: str, port: int, justification: str, ip: str | None
) -> ConnectorDestination:
    if not (p.has("connectors.manage") or p.has("org.manage")):
        raise Forbidden("Only database or organisation administrators can request connector destinations.")
    if len(justification.strip()) < 20:
        raise PolicyViolation("Explain why PRIVEX needs to reach this destination (at least 20 characters).")
    norm = _normalise_request(engine, kind, value, port)
    dup = db.scalar(
        select(ConnectorDestination).where(
            ConnectorDestination.engine == engine,
            ConnectorDestination.kind == kind,
            ConnectorDestination.value == norm,
            ConnectorDestination.port == port,
            ConnectorDestination.status.in_(("pending", "approved")),
        )
    )
    if dup:
        raise Conflict(f"This destination is already {dup.status} (#{dup.id}).")
    d = ConnectorDestination(
        engine=engine, kind=kind, value=norm, port=port, justification=justification.strip(), requested_by=p.employee_id
    )
    db.add(d)
    db.flush()
    audit.record(db, action="DESTINATION_REQUESTED", actor_id=p.employee_id, resource=f"{engine} {kind} {norm}:{port}",
                 new_state="pending", details=justification.strip()[:1000], ip=ip)  # fmt: skip
    db.commit()
    return d


def _get(db: Session, dest_id: int) -> ConnectorDestination:
    d = db.scalar(select(ConnectorDestination).where(ConnectorDestination.id == dest_id).with_for_update())
    if not d:
        raise NotFound("Destination not found.")
    return d


def decide(db: Session, p: Principal, dest_id: int, *, approve: bool, comment: str, ip: str | None) -> ConnectorDestination:
    if not p.has("org.manage"):
        raise Forbidden("Only an organisation owner can approve or reject connector destinations.")
    d = _get(db, dest_id)
    if d.status != "pending":
        raise Conflict(f"Destination #{d.id} is {d.status}.")
    if d.requested_by == p.employee_id:
        raise Forbidden("You cannot approve or reject a destination you requested. Another owner must decide.")
    if not approve and len(comment.strip()) < 5:
        raise PolicyViolation("Explain the rejection.")
    if approve:
        _normalise_request(d.engine, d.kind, d.value, d.port)  # re-check: blocks or the ceiling may have changed
    d.status = "approved" if approve else "rejected"
    d.decided_by, d.decided_at, d.decision_comment = p.employee_id, utcnow(), comment.strip() or None
    audit.record(db, action="DESTINATION_APPROVED" if approve else "DESTINATION_REJECTED", actor_id=p.employee_id,
                 resource=f"{d.engine} {d.kind} {d.value}:{d.port}", previous_state="pending", new_state=d.status,
                 details=comment.strip()[:1000], ip=ip)  # fmt: skip
    db.commit()
    return d


def modify(
    db: Session, p: Principal, dest_id: int, *, engine: str, kind: str, value: str, port: int, justification: str, ip: str | None
) -> ConnectorDestination:
    """Changing what a destination covers always needs a new approval."""
    if not (p.has("connectors.manage") or p.has("org.manage")):
        raise Forbidden("Only database or organisation administrators can change connector destinations.")
    d = _get(db, dest_id)
    if d.status not in ("pending", "approved"):
        raise Conflict(f"Destination #{d.id} is {d.status}; request a new one instead.")
    norm = _normalise_request(engine, kind, value, port)
    before = f"{d.engine} {d.kind} {d.value}:{d.port} ({d.status})"
    d.engine, d.kind, d.value, d.port = engine, kind, norm, port
    d.justification = justification.strip() or d.justification
    d.status, d.requested_by, d.requested_at = "pending", p.employee_id, utcnow()
    d.decided_by = d.decided_at = d.decision_comment = None
    db.flush()
    audit.record(db, action="DESTINATION_MODIFIED", actor_id=p.employee_id, resource=f"destination {d.id}", previous_state=before,
                 new_state=f"{engine} {kind} {norm}:{port} (pending re-approval)", ip=ip)  # fmt: skip
    db.commit()
    return d


def revoke(db: Session, p: Principal, dest_id: int, *, comment: str, ip: str | None) -> ConnectorDestination:
    if not p.has("org.manage"):
        raise Forbidden("Only an organisation owner can revoke connector destinations.")
    d = _get(db, dest_id)
    if d.status not in ("approved", "pending"):
        raise Conflict(f"Destination #{d.id} is {d.status}.")
    before = d.status
    d.status, d.revoked_by, d.revoked_at = "revoked", p.employee_id, utcnow()
    if comment.strip():
        d.decision_comment = comment.strip()
    audit.record(db, action="DESTINATION_REVOKED", actor_id=p.employee_id, resource=f"{d.engine} {d.kind} {d.value}:{d.port}",
                 previous_state=before, new_state="revoked", details=comment.strip()[:1000], ip=ip)  # fmt: skip
    db.commit()
    return d


# ---------------------------------------------------------------- connection-time check


def _approved(db: Session, engine: str, port: int) -> list[ConnectorDestination]:
    return list(
        db.scalars(
            select(ConnectorDestination).where(
                ConnectorDestination.org_id == require_org(db),
                ConnectorDestination.engine == engine,
                ConnectorDestination.port == port,
            )
        )
    )


def _covers_private(entries: list[ConnectorDestination], addr: netguard.IP) -> bool:
    for e in entries:
        if e.status != "approved":
            continue
        if e.kind == "ip" and netguard.to_ip(e.value) == addr:
            return True
        if e.kind == "cidr" and addr in ipaddress.ip_network(e.value):
            return True
    return False


def vet(db: Session, *, engine: str, host: str, port: int) -> Vetted:
    """Decide whether this organisation may connect to engine://host:port right now.

    Resolves afresh, applies hard blocks, the mixed-answer rule, the private ceiling and the
    organisation's approvals. Returns the IP to pin, or raises ``DestinationError``.
    """
    norm = netguard.normalise_host(host)
    addrs = netguard.resolve(norm, port)
    for a in addrs:
        reason = netguard.block_reason(a, port)
        if reason:
            raise DestinationError("destination_blocked", f"Connections to {reason.replace('_', '-')} destinations are never allowed.",
                                   category=reason)  # fmt: skip
    private = [netguard.is_private(a) for a in addrs]
    if any(private) and not all(private):
        raise DestinationError("destination_mixed_dns", f"{norm} resolves to both public and private addresses; it is refused.")
    if all(private):
        outside = [str(a) for a in addrs if not netguard.in_private_ceiling(a)]
        if outside:
            raise DestinationError("destination_outside_private_ceiling",
                                   "The destination is a private address outside the networks the PRIVEX operator allows for customer databases.",
                                   addresses=", ".join(outside))  # fmt: skip
    entries = _approved(db, engine, port)
    lit = netguard.literal_ip(norm)
    match = None
    for e in entries:
        if e.status != "approved":
            continue
        if lit is not None:
            if (e.kind == "ip" and netguard.to_ip(e.value) == lit) or (
                e.kind == "cidr" and netguard.is_private(lit) and lit in ipaddress.ip_network(e.value)
            ):
                match = e
                break
        elif e.kind == "hostname" and e.value == norm:
            if all(private) and not all(_covers_private(entries, a) for a in addrs):
                continue  # a private answer must also be inside an approved private IP/CIDR
            match = e
            break
    if match is None:
        for e in entries:  # explain a non-approved entry for the same target, if any
            same = (e.kind == "hostname" and e.value == norm) or (lit is not None and e.kind == "ip" and netguard.to_ip(e.value) == lit)
            if same and e.status != "approved":
                raise DestinationError(f"destination_{e.status}", f"The destination {norm}:{port} for {engine} is {e.status} (#{e.id}).",
                                       destination_id=e.id)  # fmt: skip
        raise DestinationError("destination_not_approved",
                               f"{engine} connections to {norm}:{port} have not been approved for your organisation. "
                               "Request approval under Settings → Organisation → Connector destinations.",
                               engine=engine, host=norm, port=port)  # fmt: skip
    return Vetted(ip=str(addrs[0]), destination_id=match.id, resolved=tuple(str(a) for a in addrs))


def check_storable(host: str, port: int) -> None:
    """At create/re-point time: refuse hard-blocked or unusable targets immediately.

    Approval is checked at connection time (the destination can be requested afterwards)."""
    norm = netguard.normalise_host(host)
    for a in netguard.resolve(norm, port):
        reason = netguard.block_reason(a, port)
        if reason:
            raise DestinationError("destination_blocked", f"Connections to {reason.replace('_', '-')} destinations are never allowed.",
                                   category=reason)  # fmt: skip


# ---------------------------------------------------------------- upgrade path


def backfill_pending(db: Session) -> int:
    """Job: create a pending request for every existing connection whose destination has no entry.

    Nothing is approved: such connections stay refused until an owner decides."""
    created = 0
    for c in db.scalars(select(DbConnection)):
        try:
            norm = netguard.normalise_host(c.host)
        except DestinationError:
            continue
        kind = "ip" if netguard.literal_ip(norm) is not None else "hostname"
        exists = db.scalar(
            select(ConnectorDestination.id).where(
                ConnectorDestination.engine == c.adapter,
                ConnectorDestination.kind == kind,
                ConnectorDestination.value == norm,
                ConnectorDestination.port == c.port,
            )
        )
        if exists:
            continue
        d = ConnectorDestination(engine=c.adapter, kind=kind, value=norm, port=c.port, requested_by=MIGRATION_REQUESTER,
                                 justification=f"Created automatically for existing connection {c.id} ({c.database_id}) when "
                                 "destination approval became mandatory. Approve to let the connection work again.")  # fmt: skip
        db.add(d)
        db.flush()
        audit.record(db, action="DESTINATION_REQUESTED", actor_id="system", resource=f"{c.adapter} {kind} {norm}:{c.port}",
                     new_state="pending", details=f"Backfilled for existing connection {c.id}; not approved.")  # fmt: skip
        created += 1
    return created
