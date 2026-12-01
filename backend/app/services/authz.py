"""Server-side authorisation (port of ``src/services/authz.ts``).

The caller's identity and role always come from the server session (``Principal``), never from
request bodies. Database ownership is read from ``database_owners``.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import Forbidden, NotFound, PolicyViolation
from app.models import DatabaseAsset, DatabaseOwner, DbSchema, DbTable, Employee, UserAccount
from app.models.common import PRIVILEGES

ADMIN_ONLY_MESSAGE = "Only a governance administrator can make this change."


@dataclass(frozen=True)
class Principal:
    user_id: int
    employee_id: str
    name: str
    app_role: str
    owned_db_ids: frozenset[str] = field(default_factory=frozenset)

    @property
    def is_admin(self) -> bool:
        return self.app_role == "governance_admin"

    @property
    def is_owner(self) -> bool:
        return bool(self.owned_db_ids)

    @property
    def roles(self) -> list[str]:
        out = ["governance_admin"] if self.is_admin else ["employee"]
        if self.is_owner:
            out.append("database_owner")
        return out


def build_principal(db: Session, user: UserAccount) -> Principal:
    emp = db.get(Employee, user.employee_id)
    owned = db.scalars(select(DatabaseOwner.database_id).where(DatabaseOwner.employee_id == user.employee_id)).all()
    return Principal(user.id, user.employee_id, emp.name if emp else user.employee_id, user.app_role, frozenset(owned))


# ---------------------------------------------------------------- rules


def can_decide_on_database(p: Principal, database_id: str) -> bool:
    return p.is_admin or database_id in p.owned_db_ids


def decision_block_reason(db: Session, p: Principal, subject_id: str, database_id: str, noun: str = "request") -> str | None:
    if subject_id == p.employee_id:
        return f"You cannot approve your own {noun}."
    if not can_decide_on_database(p, database_id):
        asset = db.get(DatabaseAsset, database_id)
        owner_id = db.scalar(
            select(DatabaseOwner.employee_id).where(DatabaseOwner.database_id == database_id, DatabaseOwner.is_primary.is_(True))
        )
        owner = db.get(Employee, owner_id) if owner_id else None
        return f"Only the data owner ({owner.name if owner else 'the data owner'}) or a governance administrator can decide on access to {asset.name if asset else database_id}."
    return None


def can_revoke_grant(p: Principal, holder_id: str | None, database_id: str) -> bool:
    return holder_id == p.employee_id or can_decide_on_database(p, database_id)


def require_admin(p: Principal) -> None:
    if not p.is_admin:
        raise Forbidden(ADMIN_ONLY_MESSAGE)


def require_decision_rights(db: Session, p: Principal, subject_id: str, database_id: str, noun: str = "request") -> None:
    reason = decision_block_reason(db, p, subject_id, database_id, noun)
    if reason:
        raise Forbidden(reason)


def require_self_or_admin(p: Principal, subject_id: str, what: str) -> None:
    if subject_id != p.employee_id and not p.is_admin:
        raise Forbidden(f"You can only {what} for yourself.")


# ---------------------------------------------------------------- validation (defence in depth)


def validate_scope(db: Session, database_id: str, schema: str | None, table: str | None) -> DatabaseAsset:
    asset = db.get(DatabaseAsset, database_id)
    if not asset:
        raise NotFound("Unknown database.")
    if table and not schema:
        raise PolicyViolation("A table requires a schema.")
    if schema:
        sch = db.scalar(select(DbSchema).where(DbSchema.database_id == database_id, DbSchema.name == schema))
        if not sch:
            raise PolicyViolation("Unknown schema.")
        if table and not db.scalar(select(DbTable.id).where(DbTable.schema_id == sch.id, DbTable.name == table)):
            raise PolicyViolation("Unknown table.")
    return asset


def normalise_privileges(privs: list[str]) -> list[str]:
    bad = [p for p in privs if p not in PRIVILEGES]
    if bad:
        raise PolicyViolation(f"Unknown privilege: {', '.join(sorted(set(bad)))}.")
    uniq = sorted(set(privs), key=PRIVILEGES.index)
    if not uniq:
        raise PolicyViolation("Select at least one permission.")
    return uniq


def validate_request_policy(privileges: list[str], duration_hours: int | None, justification: str) -> None:
    s = get_settings()
    if len(justification.strip()) < 20:
        raise PolicyViolation("Provide a business justification of at least 20 characters.")
    if duration_hours is not None and duration_hours <= 0:
        raise PolicyViolation("Invalid duration.")
    if ("ADMIN" in privileges or "DROP" in privileges) and (duration_hours is None or duration_hours > s.max_privileged_hours):
        raise PolicyViolation(f"Policy: administrative or DROP privileges are limited to {s.max_privileged_hours} hours.")
