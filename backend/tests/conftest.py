"""Test fixtures backed by a real PostgreSQL server (the dev container from docker-compose).

A template database is migrated once per test session; every test that needs the database gets a
fresh copy (``CREATE DATABASE … TEMPLATE``), so tests are isolated and the append-only audit
trigger never has to be bypassed.

The application under test connects as a least-privileged, non-owner runtime role (like production),
so PostgreSQL Row-Level Security is enforced in every test. ``fresh_db_url`` is the owner URL, for
tests that need to inspect or tamper with the database directly.
"""

from __future__ import annotations

import contextlib
import os
import secrets
import uuid
from argparse import Namespace
from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.engine import make_url

BACKEND = Path(__file__).resolve().parents[1]
TEMPLATE = "privex_test_tpl"
RUNTIME_ROLE = "privex_test_rt"
RUNTIME_SECRET = secrets.token_urlsafe(24)


def _base_url() -> str:
    os.environ.setdefault("PRIVEX_ENV", "test")
    from app.core.config import get_settings

    get_settings.cache_clear()
    return get_settings().database_url.get_secret_value()


def _admin_conninfo(url: str) -> str:
    u = make_url(url)
    return f"host={u.host} port={u.port or 5432} user={u.username} password={u.password} dbname=postgres"


def _with_db(url: str, name: str) -> str:
    return make_url(url).set(database=name).render_as_string(hide_password=False)


def runtime_url_for(owner_url: str) -> str:
    """The same database, reached as the least-privileged runtime role."""
    return make_url(owner_url).set(username=RUNTIME_ROLE, password=RUNTIME_SECRET).render_as_string(hide_password=False)


def _run_migrations(url: str, revision: str = "head", down: bool = False) -> None:
    from alembic.config import Config

    from alembic import command

    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    cfg.cmd_opts = Namespace(x=[f"url={url}"])  # type: ignore[assignment]
    (command.downgrade if down else command.upgrade)(cfg, revision)


def _reset_caches() -> None:
    from app.core.config import get_settings
    from app.db.session import get_engine, get_sessionmaker

    with contextlib.suppress(Exception):
        get_engine().dispose()
    get_engine.cache_clear()
    get_sessionmaker.cache_clear()
    get_settings.cache_clear()


@pytest.fixture(scope="session")
def pg_base_url() -> str:
    return _base_url()


@pytest.fixture(scope="session")
def template_db(pg_base_url: str) -> str:
    admin = _admin_conninfo(pg_base_url)
    with psycopg.connect(admin, autocommit=True) as conn:
        conn.execute(f'DROP DATABASE IF EXISTS "{TEMPLATE}" WITH (FORCE)')
        conn.execute(f'CREATE DATABASE "{TEMPLATE}"')
    url = _with_db(pg_base_url, TEMPLATE)
    _run_migrations(url)
    from app.db.roles import ensure_app_role

    # Grants are stored in the template's catalogue, so every copy inherits them.
    ensure_app_role(url, runtime_url_for(url))
    return url


@pytest.fixture
def fresh_db_url(pg_base_url: str, template_db: str) -> Iterator[str]:
    """A brand-new migrated database for this test; settings point at it."""
    name = f"privex_t_{uuid.uuid4().hex[:12]}"
    admin = _admin_conninfo(pg_base_url)
    with psycopg.connect(admin, autocommit=True) as conn:
        conn.execute(f'CREATE DATABASE "{name}" TEMPLATE "{TEMPLATE}"')
    url = _with_db(pg_base_url, name)
    old = os.environ.get("PRIVEX_DATABASE_URL")
    old_mig = os.environ.get("PRIVEX_MIGRATION_DATABASE_URL")
    os.environ["PRIVEX_DATABASE_URL"] = runtime_url_for(url)
    os.environ["PRIVEX_MIGRATION_DATABASE_URL"] = url
    os.environ["PRIVEX_ENV"] = "test"
    os.environ["PRIVEX_JOBS_ENABLED"] = "false"
    _reset_caches()
    try:
        yield url
    finally:
        _reset_caches()
        if old is None:
            os.environ.pop("PRIVEX_DATABASE_URL", None)
        else:
            os.environ["PRIVEX_DATABASE_URL"] = old
        if old_mig is None:
            os.environ.pop("PRIVEX_MIGRATION_DATABASE_URL", None)
        else:
            os.environ["PRIVEX_MIGRATION_DATABASE_URL"] = old_mig
        with psycopg.connect(admin, autocommit=True) as conn:
            conn.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')


@pytest.fixture
def empty_db_url(pg_base_url: str) -> Iterator[str]:
    """An empty, unmigrated database (migration tests)."""
    name = f"privex_m_{uuid.uuid4().hex[:12]}"
    admin = _admin_conninfo(pg_base_url)
    with psycopg.connect(admin, autocommit=True) as conn:
        conn.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_db(pg_base_url, name)
    finally:
        with psycopg.connect(admin, autocommit=True) as conn:
            conn.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')


TEST_ORG_SLUG = "test-org"


@pytest.fixture
def db(fresh_db_url: str):  # type: ignore[no-untyped-def]
    """A runtime-role session bound to a fresh organisation (enterprise plan: no usage limits)."""
    from app.db.session import get_sessionmaker, set_tenant
    from app.models import Organization

    with get_sessionmaker()() as session:
        org = Organization(name="Test Organisation", slug=TEST_ORG_SLUG, plan="enterprise")
        session.add(org)
        session.commit()
        set_tenant(session, org.id)
        yield session


@pytest.fixture
def client(fresh_db_url: str):  # type: ignore[no-untyped-def]
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app(), base_url="http://testserver") as c:
        yield c


# ---------------------------------------------------------------- seeded demo organisation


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


run_migrations = _run_migrations
