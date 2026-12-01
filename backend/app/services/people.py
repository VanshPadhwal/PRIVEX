"""Joiner / Mover / Leaver workflows and membership changes (admin only)."""

from __future__ import annotations

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.errors import Conflict, NotFound, PolicyViolation
from app.models import (
    AccessGrant,
    Department,
    EmergencySession,
    Employee,
    EmployeeActivity,
    EmployeeRole,
    GovernanceRole,
    Group,
    GroupMember,
    UserAccount,
)
from app.services import audit
from app.services.authz import Principal, require_admin
from app.services.clock import business_now, utcnow
from app.services.common import next_id
from app.services.governance import revoke_grant_row


def _emp(db: Session, emp_id: str, lock: bool = True) -> Employee:
    q = select(Employee).where(Employee.id == emp_id)
    e = db.scalar(q.with_for_update() if lock else q)
    if not e:
        raise NotFound("Employee not found.")
    return e


def _label(db: Session, kind: str, target_id: str) -> str:
    row = db.get(Group, target_id) if kind == "group" else db.get(GovernanceRole, target_id)
    if not row:
        raise NotFound(f"Unknown {kind}.")
    return row.name


def add_membership(db: Session, emp: Employee, kind: str, target_id: str, *, actor: str, reason: str) -> bool:
    label = _label(db, kind, target_id)
    model = GroupMember if kind == "group" else EmployeeRole
    col = GroupMember.group_id if kind == "group" else EmployeeRole.role_id
    if db.scalar(select(model).where(model.employee_id == emp.id, col == target_id)):  # type: ignore[attr-defined]
        return False
    db.add(GroupMember(group_id=target_id, employee_id=emp.id) if kind == "group" else EmployeeRole(employee_id=emp.id, role_id=target_id))
    db.flush()
    audit.record(
        db,
        action="MEMBERSHIP_ADDED",
        actor_id=actor,
        employee_id=emp.id,
        resource=f"{'Group' if kind == 'group' else 'Role'}: {label}",
        previous_state="Not a member",
        new_state="Member",
        details=reason,
    )
    return True


def remove_membership(db: Session, emp: Employee, kind: str, target_id: str, *, actor: str, reason: str) -> bool:
    label = _label(db, kind, target_id)
    if kind == "group":
        n = db.execute(delete(GroupMember).where(GroupMember.employee_id == emp.id, GroupMember.group_id == target_id)).rowcount
    else:
        n = db.execute(delete(EmployeeRole).where(EmployeeRole.employee_id == emp.id, EmployeeRole.role_id == target_id)).rowcount
    if not n:
        return False
    audit.record(
        db,
        action="MEMBERSHIP_REMOVED",
        actor_id=actor,
        employee_id=emp.id,
        resource=f"{'Group' if kind == 'group' else 'Role'}: {label}",
        previous_state="Member",
        new_state="Not a member",
        details=reason,
    )
    return True


def _disable_sign_in(db: Session, emp: Employee, *, actor: str, reason: str) -> None:
    from app.services.auth import revoke_all_sessions

    user = db.scalar(select(UserAccount).where(UserAccount.employee_id == emp.id))
    if user and user.is_active:
        user.is_active = False
        revoke_all_sessions(db, user, actor_id=actor, reason=reason, ip=None)


def deprovision(db: Session, emp: Employee, *, actor: str, reason: str) -> None:
    for gid in list(db.scalars(select(GroupMember.group_id).where(GroupMember.employee_id == emp.id))):
        remove_membership(db, emp, "group", gid, actor=actor, reason=reason)
    for rid in list(db.scalars(select(EmployeeRole.role_id).where(EmployeeRole.employee_id == emp.id))):
        remove_membership(db, emp, "role", rid, actor=actor, reason=reason)
    for g in db.scalars(
        select(AccessGrant)
        .where(AccessGrant.principal_type == "employee", AccessGrant.principal_id == emp.id, AccessGrant.status == "active")
        .with_for_update()
    ):
        revoke_grant_row(db, g, actor=actor, reason=reason)
    for em in db.scalars(
        select(EmergencySession).where(EmergencySession.requester_id == emp.id, EmergencySession.status == "Active").with_for_update()
    ):
        em.status = "Revoked"
        em.ended_at = business_now(db)
        from app.models import EmergencyAction

        db.add(EmergencyAction(emergency_id=em.id, at=business_now(db), by=actor, text=f"Revoked during de-provisioning: {reason}"))


def onboard(
    db: Session,
    p: Principal,
    *,
    name: str,
    email: str,
    title: str,
    department_id: str,
    manager_id: str | None,
    location: str,
    group_ids: list[str],
) -> Employee:
    require_admin(p)
    dept = db.get(Department, department_id)
    if not dept:
        raise PolicyViolation("Unknown department.")
    if manager_id and not db.get(Employee, manager_id):
        raise PolicyViolation("Unknown manager.")
    if db.scalar(select(Employee.id).where(Employee.email == email.lower())):
        raise Conflict("An employee with that email already exists.")
    now = business_now(db)
    emp = Employee(
        id=next_id(db, "seq_employee", "E{:03d}"),
        name=name.strip(),
        email=email.lower().strip(),
        title=title.strip(),
        department_id=department_id,
        manager_id=manager_id,
        location=location.strip(),
        status="active",
        account_type="human",
        hire_date=now.date(),
    )
    db.add(emp)
    db.flush()
    # A joiner counts as having just signed in so they are not flagged as dormant immediately.
    db.add(EmployeeActivity(employee_id=emp.id, last_login_at=now, source="observed"))
    audit.record(
        db,
        action="EMPLOYEE_ONBOARDED",
        actor_id=p.employee_id,
        employee_id=emp.id,
        resource=emp.name,
        previous_state="—",
        new_state=f"{emp.title} · {dept.name}",
        details=f"Joiner workflow completed with {len(group_ids)} baseline group(s).",
    )
    for gid in group_ids:
        add_membership(db, emp, "group", gid, actor=p.employee_id, reason="Joiner baseline access.")
    db.commit()
    return emp


def transfer(
    db: Session,
    p: Principal,
    *,
    employee_id: str,
    department_id: str,
    title: str,
    manager_id: str | None,
    remove_group_ids: list[str],
    add_group_ids: list[str],
    revoke_grant_ids: list[str],
) -> Employee:
    require_admin(p)
    emp = _emp(db, employee_id)
    if emp.status == "terminated":
        raise PolicyViolation("Terminated employees cannot be transferred.")
    new_dept = db.get(Department, department_id)
    if not new_dept:
        raise PolicyViolation("Unknown department.")
    prev_dept = db.get(Department, emp.department_id)
    prev = f"{prev_dept.name if prev_dept else emp.department_id} · {emp.title}"
    emp.department_id, emp.title, emp.manager_id = department_id, title.strip(), manager_id
    reason = f"Mover workflow: transfer from {prev_dept.name if prev_dept else emp.department_id}."
    for gid in remove_group_ids:
        remove_membership(db, emp, "group", gid, actor=p.employee_id, reason=reason)
    for gid in add_group_ids:
        add_membership(db, emp, "group", gid, actor=p.employee_id, reason=reason)
    revoked = 0
    for gid in revoke_grant_ids:
        g = db.scalar(select(AccessGrant).where(AccessGrant.id == gid).with_for_update())
        if not g or g.principal_type != "employee" or g.principal_id != emp.id:
            raise PolicyViolation(f"{gid} is not a direct grant of this employee.")
        revoked += int(revoke_grant_row(db, g, actor=p.employee_id, reason=reason))
    audit.record(
        db,
        action="EMPLOYEE_TRANSFERRED",
        actor_id=p.employee_id,
        employee_id=emp.id,
        resource=emp.name,
        previous_state=prev,
        new_state=f"{new_dept.name} · {emp.title}",
        details=f"{len(remove_group_ids)} group(s) removed, {len(add_group_ids)} added, {revoked} direct grant(s) revoked.",
    )
    db.commit()
    return emp


def offboard(db: Session, p: Principal, employee_id: str) -> Employee:
    require_admin(p)
    emp = _emp(db, employee_id)
    if emp.id == p.employee_id:
        raise PolicyViolation("You cannot run the leaver workflow on yourself.")
    prev = emp.status
    deprovision(db, emp, actor=p.employee_id, reason="Leaver workflow.")
    _disable_sign_in(db, emp, actor=p.employee_id, reason="Leaver workflow: account disabled.")
    emp.status = "terminated"
    emp.termination_date = emp.termination_date or business_now(db).date()
    if "(former)" not in emp.title:
        emp.title = f"{emp.title} (former)"
    audit.record(
        db,
        action="EMPLOYEE_DEACTIVATED",
        actor_id=p.employee_id,
        employee_id=emp.id,
        resource=emp.name,
        previous_state=prev,
        new_state="terminated · all access revoked",
        details="Leaver workflow completed. All memberships removed, direct grants revoked and sign-in disabled.",
    )
    db.commit()
    return emp


def set_status(db: Session, p: Principal, employee_id: str, status: str) -> Employee:
    require_admin(p)
    emp = _emp(db, employee_id)
    if emp.status == "terminated":
        raise PolicyViolation("Terminated employees cannot be reinstated here.")
    if emp.id == p.employee_id:
        raise PolicyViolation("You cannot change your own status.")
    if emp.status == status:
        return emp
    prev = emp.status
    emp.status = status
    if status == "suspended":
        from app.services.auth import revoke_all_sessions

        user = db.scalar(select(UserAccount).where(UserAccount.employee_id == emp.id))
        if user:
            revoke_all_sessions(db, user, actor_id=p.employee_id, reason="Employee suspended.", ip=None)
    else:
        act = db.get(EmployeeActivity, emp.id)
        if act:
            act.last_login_at = utcnow()
    audit.record(
        db,
        action="EMPLOYEE_SUSPENDED" if status == "suspended" else "EMPLOYEE_REINSTATED",
        actor_id=p.employee_id,
        employee_id=emp.id,
        resource=emp.name,
        previous_state=prev,
        new_state=status,
        details="Account suspended." if status == "suspended" else "Account reinstated after manager confirmation.",
    )
    db.commit()
    return emp


def change_membership(db: Session, p: Principal, *, employee_id: str, kind: str, target_id: str, add: bool, reason: str) -> bool:
    require_admin(p)
    emp = _emp(db, employee_id)
    if add and emp.status != "active":
        raise PolicyViolation("Only active employees can be given new memberships.")
    reason = reason.strip() or ("Membership added." if add else "Membership removed.")
    changed = (
        add_membership(db, emp, kind, target_id, actor=p.employee_id, reason=reason)
        if add
        else remove_membership(db, emp, kind, target_id, actor=p.employee_id, reason=reason)
    )
    db.commit()
    return changed
