"""Multi-tenancy: adversarial isolation tests.

Organisation A is the seeded demo organisation; organisation B registers through the public API
and builds its own directory, inventory and access through the API. Every test then tries to
reach the other tenant's data through manipulated identifiers, lists, filters, the audit trail,
background jobs and direct SQL as the application's runtime role.
"""

from __future__ import annotations

import psycopg
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError

from tests.helpers import ADMIN, PRIYA, RAHUL, csrf, post, put

B_OWNER_EMAIL = "founder@beta-labs.test"
B_PASSWORD = "Beta-Labs-Owner-Pass-1"  # noqa: S105  (test-only account password)


def _client():  # type: ignore[no-untyped-def]
    from app.main import create_app

    c = TestClient(create_app(), base_url="http://testserver")
    c.__enter__()
    return c


@pytest.fixture
def org_b(fresh_db_url, demo):  # type: ignore[no-untyped-def]
    """Organisation B, registered and populated through the API only."""
    c = _client()
    r = c.post(
        "/api/orgs/register",
        json={
            "organization_name": "Beta Labs",
            "slug": "beta-labs",
            "owner_name": "Bea Founder",
            "owner_email": B_OWNER_EMAIL,
            "password": B_PASSWORD,
        },
    )
    assert r.status_code == 201, r.text
    me = r.json()
    assert me["app_role"] == "org_owner" and me["organization"]["slug"] == "beta-labs"
    owner_id = me["employee_id"]
    dept = post(c, "/api/org/departments", {"name": "Engineering", "code": "ENG"})
    assert dept.status_code == 201, dept.text
    dept_id = dept.json()["id"]
    emp = post(c, "/api/people", {"name": "Bo Engineer", "email": "bo@beta-labs.test", "title": "Engineer", "department_id": dept_id})
    assert emp.status_code == 201, emp.text
    emp_id = emp.json()["id"]
    dbr = post(
        c,
        "/api/org/databases",
        {
            "name": "beta-core",
            "engine": "PostgreSQL",
            "environment": "Production",
            "criticality": "High",
            "sensitivity": "Confidential",
            "owner_id": owner_id,
        },
    )
    assert dbr.status_code == 201, dbr.text
    db_id = dbr.json()["id"]
    req = post(
        c,
        "/api/requests",
        {
            "requester_id": emp_id,
            "database_id": db_id,
            "privileges": ["SELECT"],
            "duration_hours": 8,
            "justification": "Investigate the nightly reconciliation failure.",
        },
    )
    assert req.status_code == 201, req.text
    dec = post(c, f"/api/requests/{req.json()['id']}/decision", {"approve": True, "comment": "ok"})
    assert dec.status_code == 200, dec.text
    data = {"client": c, "owner_id": owner_id, "emp_id": emp_id, "db_id": db_id, "dept_id": dept_id}
    data["request_id"], data["grant_id"] = req.json()["id"], dec.json()["grantId"]
    yield data
    c.__exit__(None, None, None)


def _owner(fresh_db_url):  # type: ignore[no-untyped-def]
    return create_engine(fresh_db_url)


def _org_ids(fresh_db_url) -> dict[str, int]:  # type: ignore[no-untyped-def]
    eng = _owner(fresh_db_url)
    with eng.connect() as c:
        out = {slug: oid for oid, slug in c.execute(text("SELECT id, slug FROM organizations"))}
    eng.dispose()
    return out


# ---------------------------------------------------------------- reads


def test_each_workspace_sees_only_its_own_data(org_b, as_user, demo):
    b = org_b["client"]
    sb = b.get("/api/state").json()
    blob_b = str(sb)
    # Nothing from the demo organisation reaches B: ids, names, e-mails, databases.
    for leak in ("E001", "DB01", "Ananya", "veridian", demo[ADMIN][0]):
        assert leak not in blob_b, leak
    assert {e["id"] for e in sb["employees"]} == {org_b["owner_id"], org_b["emp_id"]}
    assert [d["id"] for d in sb["databases"]] == [org_b["db_id"]]

    a = as_user(ADMIN)
    blob_a = str(a.get("/api/state").json())
    for leak in (org_b["owner_id"], org_b["db_id"], "beta-core", "Beta Labs", B_OWNER_EMAIL, "bo@beta-labs.test"):
        assert leak not in blob_a, leak

    assert b.get("/api/org").json()["slug"] == "beta-labs"
    assert a.get("/api/org").json()["slug"] == "test-org"
    assert {m["email"] for m in b.get("/api/org/members").json()} == {B_OWNER_EMAIL}


def test_audit_trails_and_chains_are_per_organisation(org_b, as_user):
    b = org_b["client"]
    events = b.get("/api/audit?limit=500").json()["events"]
    assert events and all(e["actorId"] in (org_b["owner_id"], "system", "anonymous") for e in events)
    assert min(int(e["id"].split("-")[1]) for e in events) == 10001  # B's own chain starts at 1
    assert not any(e["employeeId"] == "E001" or e["actorId"] == "E001" for e in events)
    # Filtering by another tenant's identifiers returns nothing rather than their events.
    assert b.get("/api/audit?actor_id=E001").json()["events"] == []
    assert b.get("/api/audit?database_id=DB01").json()["events"] == []
    vb, va = b.get("/api/audit/verify").json(), as_user(ADMIN).get("/api/audit/verify").json()
    assert vb["ok"] and va["ok"] and vb["headHash"] != va["headHash"]


# ---------------------------------------------------------------- manipulated identifiers


def test_cross_tenant_identifiers_are_not_found(org_b, as_user, fresh_db_url):
    a = as_user(ADMIN)
    b = org_b["client"]
    a_state = a.get("/api/state").json()
    a_grant = next(g["id"] for g in a_state["assignments"] if g["status"] == "active")
    a_finding = a_state["findings"][0]["id"]
    a_account = next(m["id"] for m in a.get("/api/org/members").json() if m["employeeId"] == RAHUL)

    attempts = [
        # B acting on A's records
        (b, "post", f"/api/grants/{a_grant}/revoke", {"reason": "cross-tenant"}),
        (b, "post", f"/api/people/{RAHUL}/offboard", {"reason": "cross-tenant"}),
        (b, "put", f"/api/people/{RAHUL}/status", {"status": "suspended", "reason": "cross-tenant"}),
        (b, "get", f"/api/risks/{a_finding}/history", None),
        (b, "put", f"/api/admin/accounts/{a_account}/active", {"is_active": False}),
        (b, "delete", f"/api/org/members/{a_account}", None),
        (b, "post", "/api/requests", {"database_id": "DB01", "privileges": ["SELECT"], "justification": "x" * 30}),
        (
            b,
            "post",
            "/api/org/databases",
            {
                "name": "steal",
                "engine": "PostgreSQL",
                "environment": "Production",
                "criticality": "Low",
                "sensitivity": "Public",
                "owner_id": ADMIN,
            },
        ),
        # A acting on B's records
        (a, "post", f"/api/grants/{org_b['grant_id']}/revoke", {"reason": "cross-tenant"}),
        (a, "post", f"/api/requests/{org_b['request_id']}/cancel", None),
        (a, "post", f"/api/people/{org_b['emp_id']}/offboard", {"reason": "cross-tenant"}),
        (
            a,
            "post",
            "/api/requests",
            {"requester_id": org_b["emp_id"], "database_id": org_b["db_id"], "privileges": ["SELECT"], "justification": "y" * 30},
        ),
    ]
    for c, method, url, body in attempts:
        if method == "get":
            r = c.get(url)
        elif method == "delete":
            r = c.delete(url, headers=csrf(c))
        else:
            r = getattr(c, method)(url, json=body, headers=csrf(c))
        assert r.status_code in (404, 422), (url, r.status_code, r.text)
        assert "beta" not in r.text.lower() and "veridian" not in r.text.lower()

    # Nothing changed on either side.
    eng = _owner(fresh_db_url)
    with eng.connect() as c:
        assert c.execute(text("SELECT status FROM access_grants WHERE id = :g"), {"g": a_grant}).scalar() == "active"
        assert c.execute(text("SELECT status FROM access_grants WHERE id = :g"), {"g": org_b["grant_id"]}).scalar() == "active"
        assert c.execute(text("SELECT status FROM employees WHERE id = :e"), {"e": RAHUL}).scalar() == "active"
        assert c.execute(text("SELECT is_active FROM user_accounts WHERE id = :u"), {"u": a_account}).scalar() is True
        assert c.execute(text("SELECT count(*) FROM databases WHERE name = 'steal'")).scalar() == 0
    eng.dispose()


def test_sessions_are_bound_to_their_organisation(org_b, as_user):
    """A session token from one workspace never resolves inside another, and roles never cross."""
    a = as_user(PRIYA)
    b = org_b["client"]
    # Swap B's cookies into A's client: the request is served as B (the token's own tenant), never as A.
    a.cookies.set("privex_session", b.cookies.get("privex_session"), path="/api")
    assert a.get("/api/org").json()["slug"] == "beta-labs"
    assert a.get("/api/auth/me").json()["employee_id"] == org_b["owner_id"]


# ---------------------------------------------------------------- database-level enforcement


def test_row_level_security_as_the_runtime_role(org_b, fresh_db_url):
    from tests.conftest import runtime_url_for

    ids = _org_ids(fresh_db_url)
    url = runtime_url_for(fresh_db_url).replace("postgresql+psycopg://", "postgresql://")
    with psycopg.connect(url, autocommit=False) as c:
        # No tenant context: no rows visible, and inserts are refused.
        assert c.execute("SELECT count(*) FROM employees").fetchone()[0] == 0
        assert c.execute("SELECT count(*) FROM audit_events").fetchone()[0] == 0
        with pytest.raises(psycopg.errors.InsufficientPrivilege, match="no tenant context"):
            c.execute("INSERT INTO departments (id, name, code) VALUES ('DX1', 'X', 'X')")
        c.rollback()
        # Bound to B: only B's rows, and B cannot write rows for A, or move its rows to A.
        c.execute("SELECT set_config('privex.org_id', %s, true)", (str(ids["beta-labs"]),))
        assert c.execute("SELECT count(*) FROM employees").fetchone()[0] == 2
        assert c.execute("SELECT count(*) FROM employees WHERE id = 'E001'").fetchone()[0] == 0
        assert c.execute("UPDATE employees SET name = 'pwned' WHERE id = 'E001'").rowcount == 0
        with pytest.raises(psycopg.errors.InsufficientPrivilege, match="row-level security"):
            c.execute("INSERT INTO departments (id, name, code, org_id) VALUES ('DX2', 'X', 'X', %s)", (ids["test-org"],))
        c.rollback()
        c.execute("SELECT set_config('privex.org_id', %s, true)", (str(ids["beta-labs"]),))
        with pytest.raises(psycopg.errors.InsufficientPrivilege, match="row-level security"):
            c.execute("UPDATE employees SET org_id = %s", (ids["test-org"],))
        c.rollback()
        # The sign-in lookup functions reveal only (id, org_id), nothing else.
        row = c.execute("SELECT * FROM privex_auth_account(%s)", (B_OWNER_EMAIL,)).fetchone()
        assert row is not None and row[1] == ids["beta-labs"] and len(row) == 2


def test_tenant_context_never_leaks_between_transactions(org_b, db):
    """The context is transaction-local: a pooled connection never carries a previous tenant."""
    from app.db.session import get_sessionmaker

    db.commit()
    with get_sessionmaker()() as fresh:
        assert fresh.execute(text("SELECT current_setting('privex.org_id', true)")).scalar() in ("", None)
        assert fresh.execute(text("SELECT count(*) FROM employees")).scalar() == 0


# ---------------------------------------------------------------- identity across tenants


def test_emails_are_unique_platform_wide_without_revealing_where(org_b, demo):
    b = org_b["client"]
    a_email = demo[RAHUL][0]
    r = post(b, "/api/org/invitations", {"name": "Copy Cat", "email": a_email, "app_role": "employee"})
    assert r.status_code == 409 and "veridian" not in r.text.lower() and "test-org" not in r.text
    c = _client()
    r = c.post(
        "/api/orgs/register",
        json={"organization_name": "Gamma", "slug": "gamma-co", "owner_name": "G", "owner_email": a_email, "password": B_PASSWORD},
    )
    assert r.status_code in (409, 422) and "veridian" not in r.text.lower()
    r = c.post(
        "/api/orgs/register",
        json={
            "organization_name": "Gamma",
            "slug": "beta-labs",
            "owner_name": "Gee",
            "owner_email": "g@gamma.test",
            "password": B_PASSWORD,
        },
    )
    assert r.status_code == 409
    c.__exit__(None, None, None)


def test_invitation_activation_and_role_limits(org_b):
    b = org_b["client"]
    r = post(b, "/api/org/invitations", {"name": "Ivy Auditor", "email": "ivy@beta-labs.test", "app_role": "auditor"})
    assert r.status_code == 201, r.text
    token = r.json()["activationToken"]
    ivy = _client()
    assert ivy.post("/api/auth/activate", json={"token": token, "new_password": "Quiet-Ledger-Pass-77"}).status_code == 204
    assert ivy.post("/api/auth/login", json={"email": "ivy@beta-labs.test", "password": "Quiet-Ledger-Pass-77"}).status_code == 200
    me = ivy.get("/api/auth/me").json()
    assert me["app_role"] == "auditor" and "audit.read" in me["permissions"] and "governance.admin" not in me["permissions"]
    # An auditor reads and verifies the audit trail but cannot change anything.
    assert ivy.get("/api/audit/verify").status_code == 200
    assert post(ivy, f"/api/grants/{org_b['grant_id']}/revoke", {"reason": "auditor tries"}).status_code == 403
    assert post(ivy, "/api/org/invitations", {"name": "Eve", "email": "eve@beta-labs.test"}).status_code == 403
    # Only an owner can create owners.
    r = post(b, "/api/org/invitations", {"name": "Adam Admin", "email": "adam@beta-labs.test", "app_role": "governance_admin"})
    adam = _client()
    adam.post("/api/auth/activate", json={"token": r.json()["activationToken"], "new_password": "Brisk-Harbor-Pass-77"})
    adam.post("/api/auth/login", json={"email": "adam@beta-labs.test", "password": "Brisk-Harbor-Pass-77"})
    r = post(adam, "/api/org/invitations", {"name": "Otto Owner", "email": "otto@beta-labs.test", "app_role": "org_owner"})
    assert r.status_code == 422
    members = adam.get("/api/org/members").json()
    ivy_acct = next(m["id"] for m in members if m["email"] == "ivy@beta-labs.test")
    assert put(adam, f"/api/admin/accounts/{ivy_acct}/role", {"app_role": "org_owner"}).status_code == 422
    # Owners cannot be removed by administrators either.
    owner_acct = next(m["id"] for m in members if m["email"] == B_OWNER_EMAIL)
    assert adam.delete(f"/api/org/members/{owner_acct}", headers=csrf(adam)).status_code == 422
    for c in (ivy, adam):
        c.__exit__(None, None, None)


def test_custom_roles_grant_only_listed_permissions(org_b):
    b = org_b["client"]
    assert post(b, "/api/org/roles", {"name": "Sneaky", "permissions": ["org.manage"]}).status_code == 422
    assert post(b, "/api/org/roles", {"name": "Bad", "permissions": ["everything"]}).status_code == 422
    role = post(b, "/api/org/roles", {"name": "Audit reader", "permissions": ["audit.read"]})
    assert role.status_code == 201, role.text
    r = post(b, "/api/org/invitations", {"name": "Cara", "email": "cara@beta-labs.test", "app_role": "employee"})
    cara = _client()
    cara.post("/api/auth/activate", json={"token": r.json()["activationToken"], "new_password": "Mossy-Lantern-Pass-7"})
    cara.post("/api/auth/login", json={"email": "cara@beta-labs.test", "password": "Mossy-Lantern-Pass-7"})
    assert cara.get("/api/audit/verify").status_code == 403
    acct = r.json()["member"]["id"]
    r = put(b, f"/api/admin/accounts/{acct}/role", {"app_role": "employee", "custom_role_id": role.json()["id"]})
    assert r.status_code == 200, r.text
    # The role change ended Cara's sessions; after signing in again the custom permission applies.
    assert cara.get("/api/audit/verify").status_code == 401
    cara.post("/api/auth/login", json={"email": "cara@beta-labs.test", "password": "Mossy-Lantern-Pass-7"})
    assert cara.get("/api/audit/verify").status_code == 200
    assert cara.get("/api/auth/me").json()["custom_role"] == "Audit reader"
    # Deleting a role that is still assigned is refused.
    assert b.delete(f"/api/org/roles/{role.json()['id']}", headers=csrf(b)).status_code == 422
    cara.__exit__(None, None, None)


# ---------------------------------------------------------------- plans, lifecycle, jobs


def test_plan_user_limit_is_enforced(org_b, fresh_db_url):
    eng = _owner(fresh_db_url)
    with eng.begin() as c:
        c.execute(text("UPDATE organizations SET max_users = 1 WHERE slug = 'beta-labs'"))
    eng.dispose()
    r = post(org_b["client"], "/api/org/invitations", {"name": "One Too Many", "email": "x@beta-labs.test"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "plan_limit"


def test_settings_tighten_policy_and_are_validated(org_b):
    b = org_b["client"]
    assert b.patch("/api/org", json={"settings": {"max_privileged_hours": 500}}, headers=csrf(b)).status_code == 422
    assert b.patch("/api/org", json={"settings": {"unknown": 1}}, headers=csrf(b)).status_code == 422
    r = b.patch(
        "/api/org", json={"settings": {"min_justification_chars": 60, "allowed_email_domains": ["beta-labs.test"]}}, headers=csrf(b)
    )
    assert r.status_code == 200 and r.json()["settings"]["min_justification_chars"] == 60
    short = "Investigate the nightly reconciliation failure."  # 47 characters: was enough, now too short
    r = post(
        b,
        "/api/requests",
        {"requester_id": org_b["emp_id"], "database_id": org_b["db_id"], "privileges": ["SELECT"], "justification": short},
    )
    assert r.status_code == 422 and "60" in r.json()["error"]["message"]
    r = post(b, "/api/org/invitations", {"name": "Outsider", "email": "someone@elsewhere.test"})
    assert r.status_code == 422


def test_suspension_blocks_sign_in_and_existing_sessions(org_b, as_user):
    from app.cli import main

    b = org_b["client"]
    main(["org", "suspend", "--slug", "beta-labs", "--reason", "Unpaid invoice (test)"])
    assert b.get("/api/auth/me").status_code == 401
    c = _client()
    r = c.post("/api/auth/login", json={"email": B_OWNER_EMAIL, "password": B_PASSWORD})
    assert r.status_code == 401 and r.json()["error"]["code"] == "org_inactive"
    # The other organisation is unaffected.
    assert as_user(ADMIN).get("/api/org").status_code == 200
    main(["org", "reactivate", "--slug", "beta-labs", "--reason", "Paid"])
    assert c.post("/api/auth/login", json={"email": B_OWNER_EMAIL, "password": B_PASSWORD}).status_code == 200
    c.__exit__(None, None, None)


def test_deletion_request_retention_and_purge(org_b, as_user, fresh_db_url, monkeypatch):
    from app.cli import main

    b = org_b["client"]
    ids = _org_ids(fresh_db_url)
    assert post(b, "/api/org/deletion", {"confirm_slug": "wrong-slug"}).status_code == 422
    r = post(b, "/api/org/deletion", {"confirm_slug": "beta-labs"})
    assert r.status_code == 200 and r.json()["status"] == "pending_deletion"
    assert b.get("/api/auth/me").status_code == 401
    # Before the retention date nothing can be purged.
    with pytest.raises(SystemExit, match="retention period"):
        main(["org", "purge", "--slug", "beta-labs", "--confirm", "beta-labs"])
    with pytest.raises(SystemExit, match="Confirmation"):
        main(["org", "purge", "--slug", "beta-labs", "--confirm", "nope"])
    eng = _owner(fresh_db_url)
    with eng.begin() as c:
        c.execute(text("UPDATE organizations SET retention_until = now() - interval '1 day' WHERE slug = 'beta-labs'"))
    main(["org", "purge", "--slug", "beta-labs", "--confirm", "beta-labs"])
    with eng.connect() as c:
        b_id = ids["beta-labs"]
        for table in ("employees", "user_accounts", "audit_events", "access_grants", "databases", "sessions"):
            assert c.execute(text(f"SELECT count(*) FROM {table} WHERE org_id = :o"), {"o": b_id}).scalar() == 0, table  # noqa: S608
        assert c.execute(text("SELECT count(*) FROM organizations WHERE slug = 'beta-labs'")).scalar() == 0
        assert c.execute(text("SELECT count(*) FROM employees WHERE org_id = :o"), {"o": ids["test-org"]}).scalar() > 0
        # The append-only protection is back in force after the purge.
        with pytest.raises(DBAPIError, match="append-only"):
            c.execute(text("DELETE FROM audit_events"))
    eng.dispose()
    assert as_user(ADMIN).get("/api/audit/verify").json()["ok"] is True


def test_background_jobs_process_each_organisation_separately(org_b, fresh_db_url, db):
    from app.jobs.scheduler import run_jobs_once

    eng = _owner(fresh_db_url)
    with eng.begin() as c:
        c.execute(text("UPDATE access_grants SET expires_at = now() - interval '1 hour' WHERE id = :g"), {"g": org_b["grant_id"]})
    res = run_jobs_once()
    assert all(not str(v).startswith("error") for v in res.values()), res
    with eng.connect() as c:
        assert c.execute(text("SELECT status FROM access_grants WHERE id = :g"), {"g": org_b["grant_id"]}).scalar() == "expired"
        # B's expiry audit event is in B's chain, not the demo organisation's.
        org = c.execute(text("SELECT org_id FROM access_grants WHERE id = :g"), {"g": org_b["grant_id"]}).scalar()
        ev = (
            c.execute(text("SELECT org_id FROM audit_events WHERE action = 'ACCESS_EXPIRED' AND resource LIKE '%beta-core%'"))
            .scalars()
            .all()
        )
        assert ev and set(ev) == {org}
    eng.dispose()
    assert org_b["client"].get("/api/audit/verify").json()["ok"] is True


def test_registration_can_be_disabled(fresh_db_url, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "public_registration", False)
    c = _client()
    assert c.get("/api/orgs/registration").json()["enabled"] is False
    r = c.post(
        "/api/orgs/register",
        json={
            "organization_name": "Nope",
            "slug": "nope-co",
            "owner_name": "No Body",
            "owner_email": "n@nope.test",
            "password": B_PASSWORD,
        },
    )
    assert r.status_code == 403
    c.__exit__(None, None, None)


def test_cli_create_org_with_activation_link(fresh_db_url, capsys):
    from app.cli import main

    main(
        [
            "create-org",
            "--name",
            "Delta Bank",
            "--slug",
            "delta-bank",
            "--owner-email",
            "cio@delta.test",
            "--owner-name",
            "Dee",
            "--plan",
            "business",
            "--activation-link",
        ]
    )
    out = capsys.readouterr().out
    assert "delta-bank" in out and "/activate?token=" in out
    token = out.split("token=")[1].split()[0]
    c = _client()
    assert c.post("/api/auth/activate", json={"token": token, "new_password": "Vivid-Compass-Pass-11"}).status_code == 204
    assert c.post("/api/auth/login", json={"email": "cio@delta.test", "password": "Vivid-Compass-Pass-11"}).status_code == 200
    org = c.get("/api/org").json()
    assert org["plan"] == "business" and org["limits"]["maxUsers"] == 500
    c.__exit__(None, None, None)
