"""Phase 3: authentication, sessions, CSRF, lockout, password lifecycle, account administration."""

from __future__ import annotations

import pytest
from sqlalchemy import text

from tests.helpers import PASSWORD, audit_actions, csrf, login, make_account, make_person, make_user, post, put


@pytest.fixture(autouse=True)
def _reset_limits():
    from app.core.ratelimit import api_write_limiter, auth_limiter
    from app.services.mailer import get_mailer

    auth_limiter.reset()
    api_write_limiter.reset()
    get_mailer.cache_clear()
    yield


def test_login_sets_secure_cookies_and_me(client, db):
    make_user(db, "E1", role="governance_admin", name="Ada Admin")
    r = login(client, "e1@corp.test")
    assert r.status_code == 200
    me = r.json()
    assert me["employee_id"] == "E1" and me["app_role"] == "governance_admin" and "governance_admin" in me["roles"]
    set_cookie = r.headers.get_list("set-cookie")
    session_cookie = next(c for c in set_cookie if c.startswith("privex_session="))
    assert "HttpOnly" in session_cookie and "SameSite=lax" in session_cookie and "Path=/api" in session_cookie
    csrf_cookie = next(c for c in set_cookie if c.startswith("privex_csrf="))
    assert "HttpOnly" not in csrf_cookie
    assert client.get("/api/auth/me").json()["name"] == "Ada Admin"
    # Only hashes are stored server-side.
    raw = client.cookies.get("privex_session")
    stored = db.execute(text("SELECT token_hash FROM sessions")).scalar()
    assert raw not in stored and len(stored) == 64
    assert db.execute(text("SELECT password_hash FROM user_accounts")).scalar().startswith("$argon2id$")


def test_wrong_password_and_unknown_email_look_identical(client, db):
    make_user(db, "E1")
    a = login(client, "e1@corp.test", "wrong-password-123")
    b = login(client, "nobody@corp.test", "wrong-password-123")
    assert a.status_code == b.status_code == 401
    assert a.json() == b.json() == {"error": {"code": "invalid_credentials", "message": "Invalid email or password."}}
    # The known account's failure is in its organisation's audit trail; a failure for an address that
    # belongs to no organisation cannot be, so it is kept in the platform's login_attempts table.
    assert audit_actions(db).count("LOGIN_FAILED") == 1
    assert db.execute(text("SELECT count(*) FROM login_attempts WHERE NOT success")).scalar() == 2


def test_lockout_after_repeated_failures(client, db):
    make_user(db, "E1")
    for _ in range(5):
        assert login(client, "e1@corp.test", "bad-password-000").status_code == 401
    r = login(client, "e1@corp.test")  # correct password, but locked
    assert r.status_code == 401 and r.json()["error"]["code"] == "account_locked"
    assert "ACCOUNT_LOCKED" in audit_actions(db)
    # Lock expires.
    db.execute(text("UPDATE user_accounts SET locked_until = now() - interval '1 minute'"))
    db.commit()
    assert login(client, "e1@corp.test").status_code == 200


def test_ip_throttling(client, db, monkeypatch):
    from app.core.config import get_settings

    make_user(db, "E1")
    monkeypatch.setattr(get_settings(), "login_ip_max_attempts", 5)
    # The test transport has no real socket address; simulate one client IP.
    monkeypatch.setattr("app.api.routes.auth.client_ip", lambda _req: "203.0.113.7")
    for i in range(5):
        login(client, f"x{i}@corp.test", "nope-nope-nope")
    r = login(client, "e1@corp.test")
    assert r.status_code == 429
    assert "LOGIN_THROTTLED" in audit_actions(db)


def test_inactive_or_terminated_cannot_sign_in(client, db):
    make_person(db, "E1")
    make_account(db, "E1", active=False)
    assert login(client, "e1@corp.test").status_code == 401
    make_user(db, "E2")
    assert login(client, "e2@corp.test").status_code == 200
    db.execute(text("UPDATE employees SET status='terminated' WHERE id='E2'"))
    db.commit()
    assert client.get("/api/auth/me").status_code == 401  # existing session stops working
    assert login(client, "e2@corp.test").status_code == 401


def test_unauthenticated_requests_rejected(client):
    r = client.get("/api/auth/me")
    assert r.status_code == 401 and r.json()["error"]["code"] == "session_expired"
    client.cookies.set("privex_session", "forged-token-value", path="/api")
    assert client.get("/api/auth/me").status_code == 401


def test_csrf_required_for_writes(client, db):
    make_user(db, "E1")
    login(client, "e1@corp.test")
    r = client.post("/api/auth/logout")
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_failed"
    r = client.post("/api/auth/logout", headers={"X-CSRF-Token": "wrong"})
    assert r.status_code == 403
    r = client.post("/api/auth/logout", headers={**csrf(client), "Origin": "https://evil.example"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "bad_origin"
    assert post(client, "/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401  # session revoked server-side


def test_session_idle_and_absolute_timeouts(client, db):
    make_user(db, "E1")
    login(client, "e1@corp.test")
    db.execute(text("UPDATE sessions SET last_seen_at = now() - interval '31 minutes'"))
    db.commit()
    assert client.get("/api/auth/me").status_code == 401
    login(client, "e1@corp.test")
    db.execute(text("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE revoked_at IS NULL"))
    db.commit()
    assert client.get("/api/auth/me").status_code == 401


def test_logout_all_revokes_other_sessions(fresh_db_url, db):
    from fastapi.testclient import TestClient

    from app.main import create_app

    make_user(db, "E1")
    app = create_app()
    with TestClient(app) as a, TestClient(app) as b:
        login(a, "e1@corp.test")
        login(b, "e1@corp.test")
        assert post(a, "/api/auth/logout-all").status_code == 204
        assert b.get("/api/auth/me").status_code == 401
        assert a.get("/api/auth/me").status_code == 401


def test_change_password(client, db):
    make_user(db, "E1")
    login(client, "e1@corp.test")
    assert (
        post(client, "/api/auth/password/change", {"current_password": "nope", "new_password": "Another-Strong-Pass-77"}).status_code == 400
    )
    r = post(client, "/api/auth/password/change", {"current_password": PASSWORD, "new_password": "short"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "weak_password"
    assert (
        post(client, "/api/auth/password/change", {"current_password": PASSWORD, "new_password": "Another-Strong-Pass-77"}).status_code
        == 204
    )
    assert client.get("/api/auth/me").status_code == 200  # current session kept
    assert login(client, "e1@corp.test", PASSWORD).status_code == 401
    assert login(client, "e1@corp.test", "Another-Strong-Pass-77").status_code == 200


def test_password_reset_flow_single_use_and_no_enumeration(client, db):
    from app.services.mailer import get_mailer

    make_user(db, "E1")
    a = client.post("/api/auth/password/forgot", json={"email": "e1@corp.test"})
    b = client.post("/api/auth/password/forgot", json={"email": "ghost@corp.test"})
    assert a.status_code == b.status_code == 202 and a.json() == b.json()
    outbox = get_mailer().outbox
    assert len(outbox) == 1 and outbox[0][0] == "e1@corp.test"
    token = outbox[0][1]
    assert db.execute(text("SELECT count(*) FROM auth_tokens WHERE token_hash = :t"), {"t": token}).scalar() == 0  # stored hashed
    assert client.post("/api/auth/password/reset", json={"token": token, "new_password": "Brand-New-Secret-91"}).status_code == 204
    assert client.post("/api/auth/password/reset", json={"token": token, "new_password": "Brand-New-Secret-92"}).status_code == 400
    assert login(client, "e1@corp.test", "Brand-New-Secret-91").status_code == 200
    db.execute(text("SELECT 1"))


def test_expired_reset_token_rejected(client, db):
    from app.services.mailer import get_mailer

    make_user(db, "E1")
    client.post("/api/auth/password/forgot", json={"email": "e1@corp.test"})
    token = get_mailer().outbox[0][1]
    db.execute(text("UPDATE auth_tokens SET expires_at = now() - interval '1 minute'"))
    db.commit()
    assert client.post("/api/auth/password/reset", json={"token": token, "new_password": "Brand-New-Secret-91"}).status_code == 400


def test_admin_creates_account_and_user_activates(client, db):
    make_user(db, "E1", role="governance_admin")
    make_person(db, "E2", name="Neha New")
    login(client, "e1@corp.test")
    r = post(client, "/api/admin/accounts", {"employee_id": "E2", "app_role": "employee"})
    assert r.status_code == 201
    token = r.json()["activation_token"]
    assert r.json()["account"]["is_active"] is False and r.json()["account"]["has_password"] is False
    assert post(client, "/api/admin/accounts", {"employee_id": "E2"}).status_code == 409
    post(client, "/api/auth/logout")
    assert login(client, "e2@corp.test", "anything-at-all-1").status_code == 401  # no password yet
    assert client.post("/api/auth/activate", json={"token": token, "new_password": "Neha-Chooses-This-1"}).status_code == 204
    me = login(client, "e2@corp.test", "Neha-Chooses-This-1").json()
    assert me["app_role"] == "employee" and me["roles"] == ["employee"]


def test_shared_accounts_cannot_get_logins(client, db):
    make_user(db, "E1", role="governance_admin")
    make_person(db, "SVC1", account_type="service")
    login(client, "e1@corp.test")
    assert post(client, "/api/admin/accounts", {"employee_id": "SVC1"}).status_code == 422


def test_employee_cannot_use_admin_endpoints_or_escalate(client, db):
    make_user(db, "E1", role="governance_admin")
    u2 = make_user(db, "E2")
    login(client, "e2@corp.test")
    assert client.get("/api/admin/accounts").status_code == 403
    assert put(client, f"/api/admin/accounts/{u2.id}/role", {"app_role": "governance_admin"}).status_code == 403
    # Role cannot be smuggled into login or any body: extra fields are rejected.
    assert (
        client.post("/api/auth/login", json={"email": "e2@corp.test", "password": PASSWORD, "app_role": "governance_admin"}).status_code
        == 422
    )
    assert client.get("/api/auth/me").json()["app_role"] == "employee"


def test_admin_guards_self_and_last_admin(client, db):
    admin = make_user(db, "E1", role="governance_admin")
    u2 = make_user(db, "E2")
    login(client, "e1@corp.test")
    assert put(client, f"/api/admin/accounts/{admin.id}/role", {"app_role": "employee"}).status_code == 422
    assert put(client, f"/api/admin/accounts/{admin.id}/active", {"is_active": False}).status_code == 422
    # Role change signs the target out.
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app()) as other:
        login(other, "e2@corp.test")
        assert put(client, f"/api/admin/accounts/{u2.id}/role", {"app_role": "governance_admin"}).status_code == 200
        assert other.get("/api/auth/me").status_code == 401
    assert "ROLE_CHANGED" in audit_actions(db)


def test_deactivation_revokes_sessions(client, db):
    make_user(db, "E1", role="governance_admin")
    u2 = make_user(db, "E2")
    from fastapi.testclient import TestClient

    from app.main import create_app

    login(client, "e1@corp.test")
    with TestClient(create_app()) as other:
        login(other, "e2@corp.test")
        assert put(client, f"/api/admin/accounts/{u2.id}/active", {"is_active": False}).status_code == 200
        assert other.get("/api/auth/me").status_code == 401


def test_auth_events_form_a_valid_chain(client, db):
    from app.services.audit import verify_chain

    make_user(db, "E1")
    login(client, "e1@corp.test", "wrong-password-1")
    login(client, "e1@corp.test")
    post(client, "/api/auth/logout")
    r = verify_chain(db)
    assert r.ok and r.events == 3
    actions = audit_actions(db)
    assert actions == ["LOGIN_FAILED", "LOGIN_SUCCEEDED", "LOGOUT"]
    # Nothing secret ends up in the log.
    blob = " ".join(str(x) for x in db.execute(text("SELECT resource, details, new_state, previous_state FROM audit_events")).all())
    assert PASSWORD not in blob and "wrong-password-1" not in blob


def test_rate_limit_on_auth_endpoints(client, db):
    for _ in range(30):
        client.post("/api/auth/password/forgot", json={"email": "a@corp.test"})
    assert client.post("/api/auth/password/forgot", json={"email": "a@corp.test"}).status_code == 429


def test_cli_create_admin_requires_password(fresh_db_url, db, monkeypatch, capsys):
    import io

    from app.cli import main

    make_person(db, "E9", email="boss@corp.test")
    monkeypatch.setattr("sys.stdin", io.StringIO("short\n"))
    with pytest.raises(SystemExit):
        main(["create-admin", "--employee-id", "E9", "--password-stdin"])
    monkeypatch.setattr("sys.stdin", io.StringIO("A-Very-Strong-Bootstrap-1\n"))
    main(["create-admin", "--employee-id", "E9", "--password-stdin"])
    assert "created" in capsys.readouterr().out
    assert db.execute(text("SELECT app_role, is_active FROM user_accounts WHERE employee_id='E9'")).one() == ("governance_admin", True)
