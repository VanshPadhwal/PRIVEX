"""Phase 10 security checks that complement the per-feature tests.

Covers: request-size limits, error responses that leak nothing, session replay after sign-out,
cross-user object access (IDOR) and production hardening of the HTTP surface.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tests.helpers import ADMIN, NEHA, RAHUL, csrf, make_user, post

GOOD = "Investigate reconciliation differences for the quarterly audit."


@pytest.fixture(autouse=True)
def _reset_limits():
    from app.core.ratelimit import api_write_limiter, auth_limiter

    auth_limiter.reset()
    api_write_limiter.reset()


def test_oversized_bodies_are_rejected_before_parsing(client):
    big = b'{"email": "a@b.test", "password": "' + b"x" * (1024 * 1024) + b'"}'
    r = client.post("/api/auth/login", content=big, headers={"Content-Type": "application/json"})
    assert r.status_code == 413 and r.json()["error"]["code"] == "payload_too_large"
    assert r.headers["X-Content-Type-Options"] == "nosniff"  # security headers on the early response too

    def chunks():  # no Content-Length: the streamed size is counted instead
        for _ in range(17):
            yield b"x" * 65536

    r = client.post("/api/auth/login", content=chunks(), headers={"Content-Type": "application/json"})
    assert r.status_code == 413


def test_unexpected_errors_reveal_nothing(fresh_db_url, db, monkeypatch):
    from app.api.routes import governance
    from app.main import create_app

    make_user(db, "E900", role="governance_admin")

    def boom(*_a, **_k):
        raise RuntimeError("connection to db failed: password=hunter2 at /srv/app/secret.py line 42")

    monkeypatch.setattr(governance, "build_snapshot", boom)
    with TestClient(create_app(), raise_server_exceptions=False) as c:
        assert c.post("/api/auth/login", json={"email": "e900@corp.test", "password": "Correct-Horse-Battery-42"}).status_code == 200
        r = c.get("/api/state")
    assert r.status_code == 500
    assert r.json() == {"error": {"code": "internal_error", "message": "An unexpected error occurred."}}
    assert "hunter2" not in r.text and "Traceback" not in r.text and "secret.py" not in r.text
    assert r.headers.get("X-Request-ID")  # correlates with the server log, which has the details


def test_session_cookie_cannot_be_replayed_after_logout(as_user, demo):
    from app.main import create_app

    rahul = as_user(RAHUL)
    stolen = rahul.cookies.get("privex_session")
    assert stolen and rahul.get("/api/auth/me").status_code == 200
    assert post(rahul, "/api/auth/logout").status_code in (200, 204)
    with TestClient(create_app()) as attacker:
        attacker.cookies.set("privex_session", stolen, path="/api")
        assert attacker.get("/api/auth/me").status_code == 401
        assert attacker.get("/api/state").status_code == 401


def test_employees_cannot_act_on_other_peoples_objects(as_user):
    rahul, neha, admin = as_user(RAHUL), as_user(NEHA), as_user(ADMIN)
    # Neha's own pending request: Rahul can neither cancel it nor see it in his snapshot.
    req = post(
        neha,
        "/api/requests",
        {"database_id": "DB06", "schema_name": "staging", "privileges": ["SELECT"], "duration_hours": 24, "justification": GOOD},
    )
    assert req.status_code == 201, req.text
    rid = req.json()["id"]
    assert post(rahul, f"/api/requests/{rid}/cancel").status_code == 403
    assert rid not in {r["id"] for r in rahul.get("/api/state").json()["requests"]}
    # Neha's grant A30: Rahul cannot extend, revoke or modify it.
    assert post(rahul, "/api/grants/A30/extensions", {"hours": 24, "reason": "Need more time for the analysis."}).status_code == 403
    assert post(rahul, "/api/grants/A30/revoke", {"reason": "Not mine to revoke at all."}).status_code == 403
    # A risk finding Rahul is not involved in: history and notes are hidden.
    mine = {f["id"] for f in rahul.get("/api/state").json()["findings"]}
    other = next(f["id"] for f in admin.get("/api/state").json()["findings"] if f["id"] not in mine)
    assert rahul.get(f"/api/risks/{other}/history").status_code in (403, 404)
    assert post(rahul, f"/api/risks/{other}/notes", {"text": "Trying to write on someone else's finding."}).status_code in (403, 404)


def test_writes_need_csrf_even_with_a_valid_session(as_user):
    rahul = as_user(RAHUL)
    body = {"database_id": "DB06", "schema_name": "staging", "privileges": ["SELECT"], "duration_hours": 24, "justification": GOOD}
    assert rahul.post("/api/requests", json=body).status_code == 403  # no token
    assert rahul.post("/api/requests", json=body, headers={"X-CSRF-Token": "forged"}).status_code == 403
    assert rahul.post("/api/requests", json=body, headers=csrf(rahul)).status_code == 201


def test_production_hides_api_docs_and_sends_hsts(fresh_db_url, monkeypatch):
    import app.main as main
    from app.core.config import get_settings

    prod = get_settings().model_copy(update={"env": "production", "jobs_enabled": False})
    monkeypatch.setattr(main, "get_settings", lambda: prod)
    with TestClient(main.create_app(), base_url="https://privex.test") as c:
        assert c.get("/api/docs").status_code == 404
        assert c.get("/api/openapi.json").status_code == 404
        r = c.get("/api/health/live")
    assert r.status_code == 200
    assert r.headers["Strict-Transport-Security"].startswith("max-age=")
    assert r.headers["Content-Security-Policy"] == "default-src 'none'; frame-ancestors 'none'"
    assert r.headers["Cache-Control"] == "no-store"


def test_database_outage_is_a_clear_503(fresh_db_url, db, monkeypatch):
    from sqlalchemy.exc import OperationalError

    from app.api.routes import governance
    from app.main import create_app

    make_user(db, "E901", role="governance_admin")

    def down(*_a, **_k):
        raise OperationalError("SELECT 1", {}, Exception("connection refused: password=hunter2"))

    monkeypatch.setattr(governance, "build_snapshot", down)
    with TestClient(create_app(), raise_server_exceptions=False) as c:
        assert c.post("/api/auth/login", json={"email": "e901@corp.test", "password": "Correct-Horse-Battery-42"}).status_code == 200
        r = c.get("/api/state")
    assert r.status_code == 503 and r.json()["error"]["code"] == "database_unavailable"
    assert r.headers["Retry-After"] and r.headers["X-Content-Type-Options"] == "nosniff"
    assert "hunter2" not in r.text and "SELECT" not in r.text
