"""Phase 12: second factor (TOTP + recovery codes), organisation sign-in policy, sessions and devices,
login history, and multi-approver access requests."""

from __future__ import annotations

import time

import pyotp
import pytest
from sqlalchemy import text

from tests.helpers import ADMIN, PASSWORD, RAHUL, VIKRAM, csrf, login, make_user, post


def _client():  # type: ignore[no-untyped-def]
    from fastapi.testclient import TestClient

    from app.main import create_app

    c = TestClient(create_app(), base_url="http://testserver")
    c.__enter__()
    return c


@pytest.fixture(autouse=True)
def _limits():
    from app.core.ratelimit import api_write_limiter, auth_limiter

    auth_limiter.reset()
    api_write_limiter.reset()


def _enrol(c) -> tuple[pyotp.TOTP, list[str]]:  # type: ignore[no-untyped-def]
    setup = post(c, "/api/auth/mfa/setup").json()
    totp = pyotp.TOTP(setup["secret"])
    assert setup["otpauthUri"].startswith("otpauth://totp/PRIVEX:")
    r = post(c, "/api/auth/mfa/enable", {"code": totp.now()})
    assert r.status_code == 200, r.text
    return totp, r.json()["recoveryCodes"]


def _next_code(totp: pyotp.TOTP, steps: int = 1) -> str:
    """A valid code for a later time step (the current one was already used and is not replayable)."""
    return totp.at(time.time() + 30 * steps)


# ---------------------------------------------------------------- TOTP


def test_mfa_enrolment_and_sign_in(client, db):
    make_user(db, "E1")
    assert login(client, "e1@corp.test").status_code == 200
    totp, codes = _enrol(client)
    assert len(codes) == 10 and len(set(codes)) == 10
    # The secret is stored encrypted and never returned again.
    raw = db.execute(text("SELECT mfa_secret_ciphertext FROM user_accounts")).scalar()
    assert totp.secret.encode() not in bytes(raw)
    assert "secret" not in client.get("/api/auth/mfa").json()
    assert client.get("/api/auth/mfa").json()["recoveryCodesLeft"] == 10

    c = _client()
    r = login(c, "e1@corp.test")
    assert r.status_code == 200 and r.json()["mfa_state"] == "pending"
    # Until the second factor is given, nothing but /auth/me, logout and /auth/mfa works.
    r = c.get("/api/state")
    assert r.status_code == 401 and r.json()["error"]["code"] == "mfa_required"
    assert c.get("/api/auth/me").json()["mfa_state"] == "pending"
    assert post(c, "/api/auth/mfa/verify", {"code": "000000"}).status_code == 400
    code = _next_code(totp)
    r = post(c, "/api/auth/mfa/verify", {"code": code})
    assert r.status_code == 200 and r.json()["mfa_state"] == "ok"
    assert c.get("/api/state").status_code == 200
    acts = [a for (a,) in db.execute(text("SELECT action FROM audit_events ORDER BY seq")).all()]
    assert {"MFA_SETUP_STARTED", "MFA_ENABLED", "LOGIN_MFA_REQUIRED", "MFA_FAILED", "LOGIN_SUCCEEDED"} <= set(acts)

    # Replay: the same code is refused for a new sign-in.
    c2 = _client()
    login(c2, "e1@corp.test")
    assert post(c2, "/api/auth/mfa/verify", {"code": code}).status_code == 400
    for c_ in (c, c2):
        c_.__exit__(None, None, None)


def test_recovery_codes_are_single_use(client, db):
    make_user(db, "E1")
    login(client, "e1@corp.test")
    _totp, codes = _enrol(client)
    c = _client()
    login(c, "e1@corp.test")
    assert post(c, "/api/auth/mfa/verify", {"recovery_code": codes[0].upper()}).status_code == 200
    c2 = _client()
    login(c2, "e1@corp.test")
    assert post(c2, "/api/auth/mfa/verify", {"recovery_code": codes[0]}).status_code == 400
    assert post(c2, "/api/auth/mfa/verify", {"recovery_code": codes[1]}).status_code == 200
    stored = [h for (h,) in db.execute(text("SELECT code_hash FROM mfa_recovery_codes")).all()]
    assert all(code not in stored for code in codes) and len(stored) == 10
    for c_ in (c, c2):
        c_.__exit__(None, None, None)


def test_wrong_codes_end_the_pending_sign_in(client, db):
    make_user(db, "E1")
    login(client, "e1@corp.test")
    _enrol(client)
    c = _client()
    login(c, "e1@corp.test")
    for _ in range(4):
        assert post(c, "/api/auth/mfa/verify", {"code": "123456"}).status_code == 400
    r = post(c, "/api/auth/mfa/verify", {"code": "123456"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "mfa_locked"
    assert c.get("/api/auth/me").status_code == 401
    c.__exit__(None, None, None)


def test_enabling_mfa_ends_other_sessions_and_disable_needs_password_and_code(client, db):
    make_user(db, "E1")
    other = _client()
    login(other, "e1@corp.test")
    login(client, "e1@corp.test")
    totp, _ = _enrol(client)
    assert other.get("/api/auth/me").status_code == 401  # opened without the second factor
    assert post(client, "/api/auth/mfa/disable", {"password": "wrong-password-xx", "code": _next_code(totp)}).status_code == 400
    assert post(client, "/api/auth/mfa/disable", {"password": PASSWORD, "code": _next_code(totp, 1)}).status_code == 204
    assert client.get("/api/auth/mfa").json()["enabled"] is False
    other.__exit__(None, None, None)


# ---------------------------------------------------------------- organisation policy


def test_organisation_can_require_mfa(client, db):
    make_user(db, "E1", role="org_owner")
    make_user(db, "E2")
    login(client, "e1@corp.test")
    r = client.patch("/api/org", json={"settings": {"require_mfa": True}}, headers=csrf(client))
    assert r.status_code == 422  # the owner must protect their own account first
    _enrol(client)
    assert client.patch("/api/org", json={"settings": {"require_mfa": True}}, headers=csrf(client)).status_code == 200

    emp = _client()
    r = login(emp, "e2@corp.test")
    assert r.status_code == 200 and r.json()["mfa_state"] == "enroll" and r.json()["mfa_required_by_org"] is True
    r = emp.get("/api/state")
    assert r.status_code == 403 and r.json()["error"]["code"] == "mfa_enrollment_required"
    totp, _ = _enrol(emp)
    assert emp.get("/api/state").status_code == 200
    # Turning it off yourself is not allowed while the organisation requires it.
    r = post(emp, "/api/auth/mfa/disable", {"password": PASSWORD, "code": _next_code(totp)})
    assert r.status_code == 422

    # Lost device: an administrator resets it; the member's sessions end and enrolment starts again.
    acct = next(m["id"] for m in client.get("/api/org/members").json() if m["email"] == "e2@corp.test")
    assert post(client, f"/api/admin/accounts/{acct}/mfa/reset").status_code == 204
    assert emp.get("/api/auth/me").status_code == 401
    assert login(emp, "e2@corp.test").json()["mfa_state"] == "enroll"
    acts = [a for (a,) in db.execute(text("SELECT action FROM audit_events ORDER BY seq")).all()]
    assert "MFA_RESET_BY_ADMIN" in acts and "ORG_SETTINGS_CHANGED" in acts
    emp.__exit__(None, None, None)


def test_ip_allowlist(client, db, monkeypatch):
    make_user(db, "E1", role="org_owner")
    make_user(db, "E2")
    ip = {"v": "203.0.113.7"}
    monkeypatch.setattr("app.api.deps.client_ip", lambda _r: ip["v"])
    monkeypatch.setattr("app.api.routes.auth.client_ip", lambda _r: ip["v"])
    login(client, "e1@corp.test")
    r = client.patch("/api/org", json={"settings": {"ip_allowlist": ["198.51.100.0/24"]}}, headers=csrf(client))
    assert r.status_code == 422 and r.json()["error"]["code"] == "ip_lockout"
    assert client.patch("/api/org", json={"settings": {"ip_allowlist": ["not-an-ip"]}}, headers=csrf(client)).status_code == 422
    r = client.patch("/api/org", json={"settings": {"ip_allowlist": ["203.0.113.0/24", "2001:db8::/32"]}}, headers=csrf(client))
    assert r.status_code == 200 and r.json()["settings"]["ip_allowlist"] == ["2001:db8::/32", "203.0.113.0/24"]

    emp = _client()
    ip["v"] = "198.51.100.9"
    r = login(emp, "e2@corp.test")
    assert r.status_code == 403 and r.json()["error"]["code"] == "ip_not_allowed"
    # An existing session moving to another network is refused too.
    r = client.get("/api/state")
    assert r.status_code == 403 and r.json()["error"]["code"] == "ip_not_allowed"
    ip["v"] = "203.0.113.50"
    assert login(emp, "e2@corp.test").status_code == 200
    emp.__exit__(None, None, None)


def test_organisation_password_length(client, db):
    make_user(db, "E1", role="org_owner")
    login(client, "e1@corp.test")
    assert client.patch("/api/org", json={"settings": {"password_min_length": 8}}, headers=csrf(client)).status_code == 422
    assert client.patch("/api/org", json={"settings": {"password_min_length": 20}}, headers=csrf(client)).status_code == 200
    r = post(client, "/api/auth/password/change", {"current_password": PASSWORD, "new_password": "Sixteen-chars-1x"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "weak_password"
    r = post(client, "/api/auth/password/change", {"current_password": PASSWORD, "new_password": "Twenty-plus-characters-9"})
    assert r.status_code == 204


# ---------------------------------------------------------------- sessions and history


def test_sessions_list_end_and_login_history(client, db):
    make_user(db, "E1")
    make_user(db, "E2")
    login(client, "e1@corp.test")
    phone = _client()
    login(phone, "e1@corp.test")
    login(phone, "e1@corp.test", "wrong-password-123")
    sessions = client.get("/api/auth/sessions").json()
    assert len(sessions) >= 2 and sum(s["current"] for s in sessions) == 1
    assert all("token" not in str(s).lower() for s in sessions)
    other = next(s for s in sessions if not s["current"])
    assert client.delete(f"/api/auth/sessions/{other['id']}", headers=csrf(client)).status_code == 204
    assert phone.get("/api/auth/me").status_code == 401
    # Someone else's session id is not found.
    e2 = _client()
    login(e2, "e2@corp.test")
    mine = e2.get("/api/auth/sessions").json()[0]["id"]
    assert client.delete(f"/api/auth/sessions/{mine}", headers=csrf(client)).status_code == 404
    assert e2.get("/api/auth/me").status_code == 200
    hist = client.get("/api/auth/login-history").json()
    assert [h["success"] for h in hist[:3]].count(False) >= 1 and any(h["success"] for h in hist)
    for c_ in (phone, e2):
        c_.__exit__(None, None, None)


# ---------------------------------------------------------------- multi-approver requests


def test_dual_approval_for_production(as_user):
    admin, vikram, rahul = as_user(ADMIN), as_user(VIKRAM), as_user(RAHUL)
    assert admin.patch("/api/org", json={"settings": {"dual_approval": "production"}}, headers=csrf(admin)).status_code == 200
    body = {
        "database_id": "DB01",
        "schema_name": None,
        "privileges": ["SELECT"],
        "duration_hours": 8,
        "justification": "Reconcile the settlement batch for the audit.",
    }
    body = {k: v for k, v in body.items() if v is not None}
    rid = post(rahul, "/api/requests", body).json()["id"]
    req = next(r for r in admin.get("/api/state").json()["requests"] if r["id"] == rid)
    assert req["approvalsRequired"] == 2 and req["approvals"] == []

    assert post(rahul, f"/api/requests/{rid}/decision", {"approve": True}).status_code == 403  # own request
    r = post(vikram, f"/api/requests/{rid}/decision", {"approve": True, "comment": "Owner OK"})
    assert r.status_code == 200 and r.json()["status"] == "Pending" and r.json()["grantId"] is None
    r = post(vikram, f"/api/requests/{rid}/decision", {"approve": True})
    assert r.status_code == 422  # the same person cannot give both approvals
    req = next(r for r in admin.get("/api/state").json()["requests"] if r["id"] == rid)
    assert [a["by"] for a in req["approvals"]] == [VIKRAM]
    r = post(admin, f"/api/requests/{rid}/decision", {"approve": True, "comment": "Second approval"})
    assert r.status_code == 200 and r.json()["status"] == "Approved" and r.json()["grantId"]

    # Non-production databases still need one approval; a rejection at any step ends the request.
    rid2 = post(rahul, "/api/requests", {**body, "database_id": "DB08"}).json()["id"]
    assert next(r for r in admin.get("/api/state").json()["requests"] if r["id"] == rid2)["approvalsRequired"] == 1
    rid3 = post(rahul, "/api/requests", {**body, "database_id": "DB07"}).json()["id"]
    post(vikram, f"/api/requests/{rid3}/decision", {"approve": True})
    r = post(admin, f"/api/requests/{rid3}/decision", {"approve": False, "comment": "Not needed any more."})
    assert r.json()["status"] == "Rejected"


def test_guessing_codes_across_new_sessions_locks_the_account(client, db):
    """A known password must not give unlimited TOTP guesses by opening new sessions."""
    make_user(db, "E1")
    login(client, "e1@corp.test")
    totp, _ = _enrol(client)
    a, b = _client(), _client()
    login(a, "e1@corp.test")
    for _ in range(3):
        assert post(a, "/api/auth/mfa/verify", {"code": "111111"}).status_code == 400
    login(b, "e1@corp.test")
    assert post(b, "/api/auth/mfa/verify", {"code": "222222"}).status_code == 400
    r = post(b, "/api/auth/mfa/verify", {"code": "333333"})
    assert r.status_code == 401  # fifth wrong code overall: the account is locked
    # Even the right code (and the right password) is refused while locked.
    assert post(a, "/api/auth/mfa/verify", {"code": _next_code(totp)}).status_code == 401
    r = login(_client(), "e1@corp.test")
    assert r.status_code == 401 and r.json()["error"]["code"] == "account_locked"
    acts = [x for (x,) in db.execute(text("SELECT action FROM audit_events ORDER BY seq")).all()]
    assert "ACCOUNT_LOCKED" in acts and acts.count("MFA_FAILED") == 5
    for c_ in (a, b):
        c_.__exit__(None, None, None)
