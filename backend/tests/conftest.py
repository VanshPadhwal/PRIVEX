"""Test fixtures backed by a real PostgreSQL server (the dev container from docker-compose).

A template database is migrated once per test session; every test that needs the database gets a
fresh copy (``CREATE DATABASE … TEMPLATE``), so tests are isolated and the append-only audit
trigger never has to be bypassed.
"""

from __future__ import annotations

import os
import uuid
from argparse import Namespace
from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest
from sqlalchemy.engine import make_url

BACKEND = Path(__file__).resolve().parents[1]
TEMPLATE = "privex_test_tpl"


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


def _run_migrations(url: str, revision: str = "head", down: bool = False) -> None:
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    cfg.cmd_opts = Namespace(x=[f"url={url}"])  # type: ignore[assignment]
    (command.downgrade if down else command.upgrade)(cfg, revision)


def _reset_caches() -> None:
    from app.core.config import get_settings
    from app.db.session import get_engine, get_sessionmaker

    try:
        get_engine().dispose()
    except Exception:  # noqa: BLE001
        pass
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
    os.environ["PRIVEX_DATABASE_URL"] = url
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


@pytest.fixture
def db(fresh_db_url: str):  # type: ignore[no-untyped-def]
    from app.db.session import get_sessionmaker

    with get_sessionmaker()() as session:
        yield session


@pytest.fixture
def client(fresh_db_url: str):  # type: ignore[no-untyped-def]
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app(), base_url="http://testserver") as c:
        yield c


run_migrations = _run_migrations
