"""Phase 2: health checks, migrations, schema constraints and configuration safety."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from tests.conftest import run_migrations


def test_health_live_and_ready(client):
    assert client.get("/api/health/live").json() == {"status": "ok"}
    r = client.get("/api/health/ready")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok" and body["database"] == "ok" and body["schema"]


def test_security_headers_and_request_id(client):
    r = client.get("/api/health/live", headers={"X-Request-ID": "abc123"})
    assert r.headers["X-Content-Type-Options"] == "nosniff"
    assert r.headers["X-Frame-Options"] == "DENY"
    assert "frame-ancestors 'none'" in r.headers["Content-Security-Policy"]
    assert r.headers["X-Request-ID"] == "abc123"
    # Unsafe request ids are replaced, never reflected.
    r = client.get("/api/health/live", headers={"X-Request-ID": "<script>"})
    assert r.headers["X-Request-ID"] != "<script>"


def test_unknown_route_returns_json_error(client):
    r = client.get("/api/does-not-exist")
    assert r.status_code == 404 and r.json()["error"]["code"] == "http_error"


def test_migrations_upgrade_downgrade_upgrade(empty_db_url):
    run_migrations(empty_db_url)
    eng = create_engine(empty_db_url)
    with eng.connect() as c:
        n = c.execute(text("select count(*) from information_schema.tables where table_schema='public'")).scalar()
    assert n == 45  # 44 tables (incl. organizations, org_roles, mfa_recovery_codes, connector_destinations) + alembic_version
    run_migrations(empty_db_url, "base", down=True)
    with eng.connect() as c:
        n = c.execute(text("select count(*) from information_schema.tables where table_schema='public'")).scalar()
        seqs = c.execute(text("select count(*) from information_schema.sequences where sequence_name like 'seq_%'")).scalar()
    assert n == 1 and seqs == 0
    run_migrations(empty_db_url)
    eng.dispose()


def test_models_match_migrations(fresh_db_url):
    """Autogenerate against the migrated database must find no differences."""
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext

    import app.models  # noqa: F401
    from app.db.base import Base

    eng = create_engine(fresh_db_url)
    with eng.connect() as c:
        diff = compare_metadata(MigrationContext.configure(c, opts={"compare_type": True}), Base.metadata)
    eng.dispose()
    assert diff == []


def _seed_minimal(db):
    db.execute(text("INSERT INTO departments (id, name, code) VALUES ('D1','Eng','ENG')"))
    db.execute(
        text(
            "INSERT INTO employees (id, name, email, department_id, hire_date) VALUES ('E1','A','a@x.test','D1','2024-01-01'), ('E2','B','b@x.test','D1','2024-01-01')"
        )
    )
    db.execute(
        text(
            "INSERT INTO databases (id, name, engine, environment, criticality, sensitivity) VALUES ('DB1','core','PostgreSQL','Production','High','Restricted')"
        )
    )
    db.commit()


def test_privilege_and_scope_constraints(db):
    _seed_minimal(db)
    now = datetime.now(UTC)
    base = "INSERT INTO access_grants (id, principal_type, principal_id, database_id, privileges, granted_by, granted_at, is_temporary, status, source{extra}) VALUES "
    with pytest.raises(IntegrityError):
        db.execute(
            text(base.format(extra="") + "('G1','employee','E1','DB1', ARRAY['SUDO'], 'E2', :t, false, 'active', 'manual')"), {"t": now}
        )
    db.rollback()
    with pytest.raises(IntegrityError):  # empty privilege list
        db.execute(
            text(base.format(extra="") + "('G1','employee','E1','DB1', ARRAY[]::text[], 'E2', :t, false, 'active', 'manual')"), {"t": now}
        )
    db.rollback()
    with pytest.raises(IntegrityError):  # temporary grant without expiry
        db.execute(
            text(base.format(extra="") + "('G1','employee','E1','DB1', ARRAY['SELECT'], 'E2', :t, true, 'active', 'manual')"), {"t": now}
        )
    db.rollback()
    with pytest.raises(IntegrityError):  # table without schema
        db.execute(
            text(
                base.format(extra=", table_name")
                + "('G1','employee','E1','DB1', ARRAY['SELECT'], 'E2', :t, false, 'active', 'manual', 't')"
            ),
            {"t": now},
        )
    db.rollback()


def test_request_self_approval_rejected_by_database(db):
    _seed_minimal(db)
    now = datetime.now(UTC)
    with pytest.raises(IntegrityError):
        db.execute(
            text(
                "INSERT INTO access_requests (id, requester_id, database_id, privileges, justification, status, submitted_at, submitted_by, decided_at, decided_by)"
                " VALUES ('R1','E1','DB1',ARRAY['SELECT'],'needed for quarterly reporting work','Approved',:t,'E1',:t,'E1')"
            ),
            {"t": now},
        )
    db.rollback()


def test_emergency_duration_capped_at_8_hours(db):
    _seed_minimal(db)
    now = datetime.now(UTC)
    with pytest.raises(IntegrityError):
        db.execute(
            text(
                "INSERT INTO emergency_sessions (id, requester_id, activated_by, database_id, privileges, reason, incident_ref, duration_hours, activated_at, expires_at)"
                " VALUES ('EM1','E1','E1','DB1',ARRAY['SELECT'],'production outage needs immediate fix','INC-1', 9, :t, :e)"
            ),
            {"t": now, "e": now + timedelta(hours=9)},
        )
    db.rollback()
    with pytest.raises(IntegrityError):  # declared 8h but expiry later than 8h
        db.execute(
            text(
                "INSERT INTO emergency_sessions (id, requester_id, activated_by, database_id, privileges, reason, incident_ref, duration_hours, activated_at, expires_at)"
                " VALUES ('EM1','E1','E1','DB1',ARRAY['SELECT'],'production outage needs immediate fix','INC-1', 8, :t, :e)"
            ),
            {"t": now, "e": now + timedelta(hours=9)},
        )
    db.rollback()


def test_audit_events_are_append_only(db, fresh_db_url):
    now = datetime.now(UTC)
    db.execute(
        text(
            "INSERT INTO audit_events (seq, id, ts, effective_ts, actor_id, action, prev_hash, hash) VALUES (1,'EVT-1',:t,:t,'system','TEST',:p,:h)"
        ),
        {"t": now, "p": "0" * 64, "h": "a" * 64},
    )
    db.commit()
    stmts = ("UPDATE audit_events SET action='X'", "DELETE FROM audit_events", "TRUNCATE audit_events")
    # The application's runtime role has no UPDATE/DELETE/TRUNCATE privilege at all...
    for stmt in stmts:
        with pytest.raises(DBAPIError, match="permission denied"):
            db.execute(text(stmt))
        db.rollback()
    # ...and even the table owner is stopped by the append-only trigger.
    owner = create_engine(fresh_db_url)
    with owner.connect() as c:
        for stmt in stmts:
            with pytest.raises(DBAPIError, match="append-only"):
                c.execute(text(stmt))
            c.rollback()
    owner.dispose()
    assert db.execute(text("SELECT count(*) FROM audit_events")).scalar() == 1


def test_production_config_rejects_unsafe_values(monkeypatch):
    from app.core.config import Settings

    # The test harness enables the loopback switch for the sample targets; production must start
    # from a clean environment (and must refuse the switch, asserted below).
    monkeypatch.delenv("PRIVEX_CONNECTOR_ALLOW_LOOPBACK_FOR_TESTS", raising=False)

    with pytest.raises(ValueError, match="Unsafe production configuration"):
        Settings(
            env="production",
            database_url="postgresql+psycopg://u:change-me@h/db",
            data_encryption_key="short",
            cookie_secure=False,
            demo_mode=True,
        )  # type: ignore[call-arg]
    safe = {"env": "production", "data_encryption_key": "k" * 44, "cookie_secure": True, "demo_mode": False}
    # The API must not run as the owner account in production (it could disable the audit trigger).
    with pytest.raises(ValueError, match="PRIVEX_MIGRATION_DATABASE_URL must be set"):
        Settings(database_url="postgresql+psycopg://u:s3cret-value-123@h/db", **safe)  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="different"):
        Settings(
            database_url="postgresql+psycopg://owner:s3cret-value-123@h/db",
            migration_database_url="postgresql+psycopg://owner:s3cret-value-123@h/db",
            **safe,  # type: ignore[arg-type]
        )
    ok = Settings(
        database_url="postgresql+psycopg://privex_app:s3cret-value-123@h/db",
        migration_database_url="postgresql+psycopg://owner:0wner-value-456@h/db",
        **safe,  # type: ignore[arg-type]
    )
    assert ok.env == "production"
    # Loopback connector targets are a test-only switch: refused in production.
    with pytest.raises(ValueError, match="PRIVEX_CONNECTOR_ALLOW_LOOPBACK_FOR_TESTS"):
        Settings(
            database_url="postgresql+psycopg://privex_app:s3cret-value-123@h/db",
            migration_database_url="postgresql+psycopg://owner:0wner-value-456@h/db",
            connector_allow_loopback_for_tests=True,
            **safe,  # type: ignore[arg-type]
        )
