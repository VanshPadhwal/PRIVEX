"""Directory and inventory registration for an organisation: departments and governed databases.

New organisations start empty; administrators register their departments and the databases
PRIVEX governs. Schemas, tables and columns can then be filled by connector discovery or entered
by the data owner. All writes are audited and limited to the caller's organisation (RLS).
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import Conflict, NotFound, PolicyViolation
from app.models import DatabaseAsset, DatabaseOwner, Department, Employee
from app.models.inventory import ENGINES, ENVIRONMENTS, LEVELS, SENSITIVITIES
from app.services import audit
from app.services.authz import Principal, require_admin
from app.services.common import next_id


def create_department(db: Session, p: Principal, *, name: str, code: str, description: str, ip: str | None) -> Department:
    require_admin(p)
    name, code = name.strip(), code.strip().upper()
    if db.scalar(select(Department.id).where((Department.name == name) | (Department.code == code))):
        raise Conflict("A department with this name or code already exists.")
    dept = Department(id=next_id(db, "seq_department", "DP{:04d}"), name=name, code=code, description=description.strip())
    db.add(dept)
    db.flush()
    audit.record(db, action="DEPARTMENT_CREATED", actor_id=p.employee_id, resource=dept.name, new_state=f"{dept.code} ({dept.id})", ip=ip)
    db.commit()
    return dept


def register_database(
    db: Session,
    p: Principal,
    *,
    name: str,
    engine: str,
    environment: str,
    criticality: str,
    sensitivity: str,
    host: str,
    description: str,
    department_id: str | None,
    owner_id: str,
    ip: str | None,
) -> DatabaseAsset:
    require_admin(p)
    for value, allowed, label in (
        (engine, ENGINES, "engine"),
        (environment, ENVIRONMENTS, "environment"),
        (criticality, LEVELS, "criticality"),
        (sensitivity, SENSITIVITIES, "sensitivity"),
    ):
        if value not in allowed:
            raise PolicyViolation(f"Unknown {label}.")
    name = name.strip()
    if db.scalar(select(DatabaseAsset.id).where(DatabaseAsset.name == name)):
        raise Conflict("A database with this name is already registered.")
    if department_id and not db.get(Department, department_id):
        raise NotFound("Department not found.")
    owner = db.get(Employee, owner_id)
    if not owner or owner.status != "active" or owner.account_type != "human":
        raise PolicyViolation("The data owner must be an active person in your directory.")
    asset = DatabaseAsset(
        id=next_id(db, "seq_database", "DB-{:04d}"),
        name=name,
        engine=engine,
        environment=environment,
        criticality=criticality,
        sensitivity=sensitivity,
        host=host.strip(),
        description=description.strip(),
        department_id=department_id,
    )
    db.add(asset)
    db.flush()
    db.add(DatabaseOwner(database_id=asset.id, employee_id=owner.id, is_primary=True))
    audit.record(
        db,
        action="DATABASE_REGISTERED",
        actor_id=p.employee_id,
        database_id=asset.id,
        resource=asset.name,
        new_state=f"{engine} · {environment} · owner {owner.name}",
        ip=ip,
    )
    db.commit()
    return asset
