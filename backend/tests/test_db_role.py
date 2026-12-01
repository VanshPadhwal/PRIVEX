"""The API's runtime database role cannot tamper with the audit trail, yet the app works under it."""

from __future__ import annotations

import os
import secrets
import uuid

import psycopg
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

from tests.conftest import _reset_caches
from tests.helpers import make_user, post


@pytest.fixture
def runtime_url(fresh_db_url):  # type: ignore[no-untyped-def]
    from app.db.roles import ensure_app_role

    role = f"privex_rt_{uuid.uuid4().hex[:10]}"
    url = make_url(fresh_db_url).set(username=role, password=secrets.token_urlsafe(24)).render_as_string(hide_password=False)
    done = ensure_app_role(fresh_db_url, url)
    assert any("created role" in d for d in done)
    assert ensure_app_role(fresh_db_url, url)  # idempotent: a second run (after the next migration) succeeds
    yield url
    _reset_caches()
    owner = make_url(fresh_db_url)
    with psycopg.connect(owner.set(drivername="postgresql").render_as_string(hide_password=False), autocommit=True) as c:
        c.execute(f'DROP OWNED BY "{role}"')
        c.execute(f'DROP ROLE IF EXISTS "{role}"')


def _conn(url: str):  # type: ignore[no-untyped-def]
    return psycopg.connect(make_url(url).set(drivername="postgresql").render_as_string(hide_password=False), autocommit=True)


def test_runtime_role_cannot_rewrite_the_audit_trail(fresh_db_url, runtime_url, db):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from app.db.roles import runtime_role_problems

    owner_engine = create_engine(fresh_db_url)
    with Session(owner_engine) as owner:
        assert runtime_role_problems(owner), "the test owner account should be reported as over-privileged"
    owner_engine.dispose()
    assert runtime_role_problems(db) == [], "the test suite itself runs as a least-privileged role"
    with _conn(runtime_url) as c:
        assert c.execute("SELECT rolsuper, rolcreaterole FROM pg_roles WHERE rolname = current_user").fetchone() == (False, False)
        for stmt in (
            "UPDATE audit_events SET action = 'X'",
            "DELETE FROM audit_events",
            "TRUNCATE audit_events",
            "ALTER TABLE audit_events DISABLE TRIGGER ALL",
            "DROP TRIGGER audit_events_no_update ON audit_events",
            "CREATE TABLE sneaky (id int)",
            "CREATE ROLE sneaky_admin SUPERUSER",
        ):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                c.execute(stmt)
        assert c.execute("SELECT has_table_privilege('audit_events', 'INSERT')").fetchone()[0] is True


def test_application_works_as_the_runtime_role(fresh_db_url, runtime_url, db, monkeypatch):
    from app.db.roles import runtime_role_problems
    from app.main import create_app

    make_user(db, "E950", role="governance_admin")
    make_user(db, "E951")
    db.close()
    monkeypatch.setitem(os.environ, "PRIVEX_DATABASE_URL", runtime_url)
    _reset_caches()
    from app.db.session import get_sessionmaker

    with get_sessionmaker()() as rt:
        assert runtime_role_problems(rt) == []
    with TestClient(create_app()) as admin:
        assert admin.post("/api/auth/login", json={"email": "e950@corp.test", "password": "Correct-Horse-Battery-42"}).status_code == 200
        r = post(
            admin,
            "/api/people",
            {"name": "Role Test Joiner", "email": "joiner.roletest@corp.test", "title": "Analyst", "department_id": "D1"},
        )
        assert r.status_code == 201, r.text
        v = admin.get("/api/audit/verify").json()
        assert v["ok"] is True and v["events"] >= 2  # login + joiner written by the runtime role, chain intact
