"""Shared test helpers: create directory people and accounts, sign in, call the API with CSRF."""

from __future__ import annotations

from datetime import date

from sqlalchemy import text

PASSWORD = "Correct-Horse-Battery-42"  # noqa: S105  (test-only account password)

# Demo personas (seeded organisation): admin, owners and employees.
ADMIN, PRIYA, SANJAY, RAHUL, NEHA, VIKRAM, KARTHIK, ROHAN = "E001", "E010", "E013", "E003", "E012", "E002", "E007", "E009"


def make_person(
    db,
    emp_id: str,
    *,
    name: str | None = None,
    email: str | None = None,
    dept: str = "D1",
    status: str = "active",
    account_type: str = "human",
) -> None:
    from app.models import Department, Employee

    if not db.get(Department, dept):
        db.add(Department(id=dept, name=f"Dept {dept}", code=dept))
        db.flush()
    db.add(
        Employee(
            id=emp_id,
            name=name or f"Person {emp_id}",
            email=email or f"{emp_id.lower()}@corp.test",
            title="Tester",
            department_id=dept,
            hire_date=date(2024, 1, 1),
            status=status,
            account_type=account_type,
        )
    )
    db.commit()


def make_account(db, emp_id: str, *, role: str = "employee", password: str = PASSWORD, active: bool = True):
    from app.core.security import hash_password
    from app.models import Employee, UserAccount

    emp = db.get(Employee, emp_id)
    u = UserAccount(
        employee_id=emp_id, email=emp.email, app_role=role, is_active=active, password_hash=hash_password(password) if password else None
    )
    db.add(u)
    db.commit()
    return u


def make_user(db, emp_id: str, role: str = "employee", **kw):
    make_person(db, emp_id, **{k: v for k, v in kw.items() if k in ("name", "email", "dept", "status", "account_type")})
    return make_account(db, emp_id, role=role)


def login(client, email: str, password: str = PASSWORD):
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    return r


def csrf(client) -> dict[str, str]:
    return {"X-CSRF-Token": client.cookies.get("privex_csrf") or ""}


def post(client, url: str, json=None):
    return client.post(url, json=json, headers=csrf(client))


def put(client, url: str, json=None):
    return client.put(url, json=json, headers=csrf(client))


def audit_actions(db) -> list[str]:
    db.expire_all()
    return [r[0] for r in db.execute(text("SELECT action FROM audit_events ORDER BY seq")).all()]
