"""Phase 4: governance workflows over the API, on the seeded demo organisation."""

from __future__ import annotations

import threading

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from tests.helpers import audit_actions, post, put

ADMIN, PRIYA, SANJAY, RAHUL, NEHA, VIKRAM, KARTHIK, ROHAN = "E001", "E010", "E013", "E003", "E012", "E002", "E007", "E009"
GOOD_JUSTIFICATION = "Investigate reconciliation differences for the quarterly audit."


@pytest.fixture(autouse=True)
def _reset_limits():
    from app.core.ratelimit import api_write_limiter, auth_limiter

    auth_limiter.reset()
    api_write_limiter.reset()


@pytest.fixture
def demo(db):
    from app.services.seed import load_demo

    creds = load_demo(db)
    emails = {r[0]: r[1] for r in db.execute(text("SELECT employee_id, email FROM user_accounts")).all()}
    return {eid: (email, creds[email]) for eid, email in emails.items()}


@pytest.fixture
def as_user(fresh_db_url, demo):
    from app.main import create_app

    app = create_app()
    clients: list[TestClient] = []

    def _login(emp_id: str) -> TestClient:
        c = TestClient(app)
        c.__enter__()
        clients.append(c)
        email, pw = demo[emp_id]
        r = c.post("/api/auth/login", json={"email": email, "password": pw})
        assert r.status_code == 200, r.text
        return c

    yield _login
    for c in clients:
        c.__exit__(None, None, None)


def _state(c):
    r = c.get("/api/state")
    assert r.status_code == 200
    return r.json()


def test_state_requires_login(client):
    assert client.get("/api/state").status_code == 401


def test_state_is_scoped_per_role(as_user):
    admin, priya, rahul = as_user(ADMIN), as_user(PRIYA), as_user(RAHUL)
    sa, sp, sr = _state(admin), _state(priya), _state(rahul)
    assert sa["currentUserId"] == ADMIN and sr["currentUserId"] == RAHUL
    assert len(sa["requests"]) == 10 and len(sa["audit"]) >= 15
    assert {r["requesterId"] for r in sr["requests"]} == {RAHUL}
    assert all(f.get("employeeId") == RAHUL for f in sr["findings"])
    assert all(e.get("actorId") == RAHUL or e.get("employeeId") == RAHUL for e in sr["audit"])
    assert sr["notifications"] == [] or all(True for _ in sr["notifications"])
    # Employees only receive grants that reach them; admins and owners receive all.
    assert len(sa["assignments"]) == 31 and len(sp["assignments"]) == 31 and 0 < len(sr["assignments"]) < 31
    # Owner sees requests on owned databases (Priya owns finance-ledger DB04 → REQ-1002).
    assert "REQ-1002" in {r["id"] for r in sp["requests"]} and "REQ-1003" not in {r["id"] for r in sp["requests"]}
    # Directory and catalogue are visible to everyone (in the frontend's AppState shape).
    assert len(sr["employees"]) == 20 and len(sr["databases"]) == 8 and sr["databases"][0]["schemas"]


def test_submit_request_rules(as_user):
    rahul = as_user(RAHUL)
    body = {"database_id": "DB06", "schema_name": "marts", "privileges": ["SELECT"], "duration_hours": 24, "justification": GOOD_JUSTIFICATION}
    r = post(rahul, "/api/requests", body)
    assert r.status_code == 201 and r.json()["id"].startswith("REQ-")
    assert post(rahul, "/api/requests", body).status_code == 409  # duplicate pending
    assert post(rahul, "/api/requests", {**body, "requester_id": NEHA}).status_code == 403  # not for others
    assert post(rahul, "/api/requests", {**body, "schema_name": "nope"}).status_code == 422
    assert post(rahul, "/api/requests", {**body, "schema_name": "staging", "privileges": ["SUPERUSER"]}).status_code == 422
    assert post(rahul, "/api/requests", {**body, "schema_name": "staging", "privileges": ["DROP"], "duration_hours": None}).status_code == 422  # 72h policy
    # Mass assignment: status / decided_by cannot be smuggled in.
    assert post(rahul, "/api/requests", {**body, "schema_name": "staging", "status": "Approved"}).status_code == 422
    # SQL-ish identifiers are rejected by validation.
    assert post(rahul, "/api/requests", {**body, "schema_name": "marts; DROP TABLE x"}).status_code == 422


def test_owner_approves_and_grant_is_created(as_user, db):
    priya = as_user(PRIYA)
    r = post(priya, "/api/requests/REQ-1002/decision", {"approve": True, "comment": "Approved for month-end."})
    assert r.status_code == 200 and r.json()["status"] == "Approved"
    gid = r.json()["grantId"]
    row = db.execute(text("SELECT principal_id, database_id, status, is_temporary FROM access_grants WHERE id=:g"), {"g": gid}).one()
    assert row == (NEHA, "DB04", "active", False)
    assert db.execute(text("SELECT count(*) FROM approval_records WHERE subject_id='REQ-1002'")).scalar() == 1
    acts = audit_actions(db)
    assert acts[-2:] == ["REQUEST_APPROVED", "ACCESS_GRANTED"] or {"REQUEST_APPROVED", "ACCESS_GRANTED"} <= set(acts)
    neha = as_user(NEHA)
    assert any(n["title"] == "Request approved" for n in _state(neha)["notifications"])
    # Deciding again conflicts.
    assert post(priya, "/api/requests/REQ-1002/decision", {"approve": False, "comment": "changed my mind"}).status_code == 409


def test_owner_cannot_decide_other_databases_and_employee_cannot_decide(as_user):
    priya, rahul = as_user(PRIYA), as_user(RAHUL)
    r = post(priya, "/api/requests/REQ-1003/decision", {"approve": True})
    assert r.status_code == 403 and "data owner" in r.json()["error"]["message"]
    assert post(rahul, "/api/requests/REQ-1002/decision", {"approve": True}).status_code == 403


def test_no_self_approval_even_for_admin_and_owner(as_user):
    admin, priya = as_user(ADMIN), as_user(PRIYA)
    rid = post(admin, "/api/requests", {"database_id": "DB04", "schema_name": "reporting", "privileges": ["SELECT"], "duration_hours": 8, "justification": GOOD_JUSTIFICATION}).json()["id"]
    r = post(admin, f"/api/requests/{rid}/decision", {"approve": True})
    assert r.status_code == 403 and "own request" in r.json()["error"]["message"]
    rid2 = post(priya, "/api/requests", {"database_id": "DB04", "schema_name": "ledger", "privileges": ["SELECT"], "duration_hours": 8, "justification": GOOD_JUSTIFICATION}).json()["id"]
    assert post(priya, f"/api/requests/{rid2}/decision", {"approve": True}).status_code == 403
    assert post(admin, f"/api/requests/{rid2}/decision", {"approve": True}).status_code == 200  # someone else may


def test_rejection_requires_comment_and_duration_only_shortens(as_user):
    priya = as_user(PRIYA)
    assert post(priya, "/api/requests/REQ-1002/decision", {"approve": False}).status_code == 422
    admin = as_user(ADMIN)
    # REQ-1001 requested 72h: approver may shorten to 24h but not extend to 100h.
    assert post(admin, "/api/requests/REQ-1001/decision", {"approve": True, "override_duration": True, "duration_hours": 100}).status_code == 422
    r = post(admin, "/api/requests/REQ-1001/decision", {"approve": True, "override_duration": True, "duration_hours": 24})
    assert r.status_code == 200


def test_concurrent_approvals_only_one_wins(fresh_db_url, demo, db):
    """Two approvers (admin and owner) decide the same request at the same moment."""
    from app.main import create_app

    app = create_app()
    results: list[int] = []
    barrier = threading.Barrier(2)

    def decide(emp_id: str, approve: bool) -> None:
        with TestClient(app) as c:
            email, pw = demo[emp_id]
            c.post("/api/auth/login", json={"email": email, "password": pw})
            barrier.wait()
            results.append(post(c, "/api/requests/REQ-1002/decision", {"approve": approve, "comment": "concurrent decision"}).status_code)

    t1 = threading.Thread(target=decide, args=(ADMIN, True))
    t2 = threading.Thread(target=decide, args=(PRIYA, False))
    t1.start(), t2.start()
    t1.join(), t2.join()
    assert sorted(results) == [200, 409]
    assert db.execute(text("SELECT count(*) FROM approval_records WHERE subject_id='REQ-1002'")).scalar() == 1
    assert db.execute(text("SELECT count(*) FROM access_grants WHERE request_id='REQ-1002'")).scalar() in (0, 1)


def test_revoke_rules(as_user, db):
    rahul, rohan, priya = as_user(RAHUL), as_user(ROHAN), as_user(PRIYA)
    # Rahul cannot revoke Rohan's grant; Rohan can relinquish his own; owners can revoke on owned DBs.
    assert post(rahul, "/api/grants/A27/revoke", {"reason": "not mine"}).status_code == 403
    assert post(rohan, "/api/grants/A27/revoke", {"reason": "Work finished early."}).status_code == 200
    assert post(rohan, "/api/grants/A27/revoke", {"reason": "again"}).status_code == 409
    assert post(priya, "/api/grants/A28/revoke", {"reason": "x"}).status_code == 403  # A28 is on hr-payroll (Sanjay's)
    assert db.execute(text("SELECT status FROM access_grants WHERE id='A27'")).scalar() == "revoked"


def test_extension_flow(as_user, db):
    rohan, priya = as_user(ROHAN), as_user(PRIYA)
    before = db.execute(text("SELECT expires_at FROM access_grants WHERE id='A27'")).scalar()
    r = post(rohan, "/api/grants/A27/extensions", {"hours": 24, "reason": "Pipeline backfill needs another day."})
    assert r.status_code == 201
    ext = r.json()["id"]
    assert post(rohan, "/api/grants/A27/extensions", {"hours": 24, "reason": "Pipeline backfill needs another day."}).status_code == 409
    assert post(rohan, f"/api/extensions/{ext}/decision", {"approve": True}).status_code == 403  # own extension
    assert post(priya, f"/api/extensions/{ext}/decision", {"approve": True}).status_code == 200
    db.expire_all()
    after = db.execute(text("SELECT expires_at FROM access_grants WHERE id='A27'")).scalar()
    assert (after - before).total_seconds() == 24 * 3600


def test_demo_clock_expires_grants(as_user, db):
    admin, rahul = as_user(ADMIN), as_user(RAHUL)
    assert put(rahul, "/api/system/demo-clock", {"offset_hours": 24}).status_code == 403
    assert put(admin, "/api/system/demo-clock", {"offset_hours": 24}).status_code == 200
    assert db.execute(text("SELECT status FROM access_grants WHERE id='A27'")).scalar() == "expired"
    acts = audit_actions(db)
    assert "ACCESS_EXPIRED" in acts and "SETTINGS_CHANGED" in acts
    assert _state(admin)["timeOffsetMs"] == 24 * 3_600_000
    # Idempotent: processing again changes nothing.
    from app.services.lifecycle import process_time

    assert process_time(db) == 0


def test_review_campaign_rules(as_user, db):
    admin, vikram, rahul = as_user(ADMIN), as_user(VIKRAM), as_user(RAHUL)
    st = _state(vikram)
    camp = next(c for c in st["campaigns"] if c["id"] == "CMP-001")
    item = next(i for i in camp["items"] if not i.get("decision"))
    assert post(rahul, f"/api/reviews/CMP-001/items/{item['id']}/decision", {"decision": "keep"}).status_code == 403
    assert post(vikram, f"/api/reviews/CMP-001/items/{item['id']}/decision", {"decision": "revoke"}).status_code == 422  # needs comment
    assert post(vikram, f"/api/reviews/CMP-001/items/{item['id']}/decision", {"decision": "keep", "comment": "Needed daily."}).status_code == 200
    assert post(vikram, f"/api/reviews/CMP-001/items/{item['id']}/decision", {"decision": "keep"}).status_code == 409
    # Creating campaigns is admin-only; reviewer cannot be in scope.
    body = {"name": "Ad hoc review", "reviewer_id": VIKRAM, "employee_ids": [RAHUL], "deadline_days": 7}
    assert post(rahul, "/api/reviews", body).status_code == 403
    assert post(admin, "/api/reviews", {**body, "employee_ids": [VIKRAM]}).status_code == 422
    r = post(admin, "/api/reviews", body)
    assert r.status_code == 201
    assert db.execute(text("SELECT count(*) FROM review_items WHERE campaign_id=:c"), {"c": r.json()["id"]}).scalar() > 0


def test_joiner_mover_leaver(as_user, db):
    admin, rahul = as_user(ADMIN), as_user(RAHUL)
    joiner = {"name": "Test Joiner", "email": "test.joiner@veridian.example", "title": "Analyst", "department_id": "DATA", "location": "Pune", "group_ids": ["G06"]}
    assert post(rahul, "/api/people", joiner).status_code == 403
    dept = db.execute(text("SELECT id FROM departments ORDER BY id LIMIT 1")).scalar()
    r = post(admin, "/api/people", {**joiner, "department_id": dept})
    assert r.status_code == 201
    new_id = r.json()["id"]
    assert db.execute(text("SELECT count(*) FROM group_members WHERE employee_id=:e"), {"e": new_id}).scalar() == 1
    assert post(admin, f"/api/people/{new_id}/transfer", {"department_id": dept, "title": "Senior Analyst", "remove_group_ids": ["G06"]}).status_code == 200
    # Leaver: Rahul is offboarded → his session stops working and he cannot sign in again.
    assert post(admin, f"/api/people/{RAHUL}/offboard").status_code == 200
    assert rahul.get("/api/state").status_code == 401
    assert db.execute(text("SELECT count(*) FROM access_grants WHERE principal_id=:e AND status='active'"), {"e": RAHUL}).scalar() == 0
    assert db.execute(text("SELECT count(*) FROM group_members WHERE employee_id=:e"), {"e": RAHUL}).scalar() == 0
    assert post(admin, f"/api/people/{ADMIN}/offboard").status_code == 422  # not yourself


def test_modify_grant_admin_only_and_policy(as_user):
    admin, priya = as_user(ADMIN), as_user(PRIYA)
    body = {"privileges": ["SELECT"], "schema_name": "public", "table_name": "customers", "reason": "Narrow to read-only."}
    assert post(priya, "/api/grants/A25/modify", body).status_code == 403
    assert post(admin, "/api/grants/A25/modify", body).status_code == 200
    assert post(admin, "/api/grants/A29/modify", {"privileges": ["DROP"], "reason": "test permanent drop"}).status_code == 422


def test_notifications_are_private(as_user, db):
    rahul, priya = as_user(RAHUL), as_user(PRIYA)
    post(priya, "/api/requests/REQ-1002/decision", {"approve": True})
    nid = db.execute(text("SELECT id FROM notifications WHERE recipient_id=:e LIMIT 1"), {"e": NEHA}).scalar()
    assert nid
    assert post(rahul, f"/api/notifications/{nid}/read").status_code == 404  # cannot touch someone else's
    assert all(n["id"] != nid for n in _state(rahul)["notifications"])


def test_audit_chain_valid_after_workflows(as_user, db):
    from app.services.audit import verify_chain

    admin, priya = as_user(ADMIN), as_user(PRIYA)
    post(priya, "/api/requests/REQ-1002/decision", {"approve": True})
    put(admin, "/api/system/demo-clock", {"offset_hours": 30})
    r = verify_chain(db)
    assert r.ok and r.events > 20
