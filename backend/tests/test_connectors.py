"""Phase 7: PostgreSQL connector against a real governed database (docker compose --profile connectors).

These tests change privileges on the *sample* target database and restore them before finishing.
They are skipped (with a reason) when the target container or its connector password is unavailable.
"""

from __future__ import annotations

import os
from pathlib import Path

import psycopg
import pytest
from sqlalchemy import text

from tests.helpers import ADMIN, KARTHIK, NEHA, RAHUL, post

TARGET = {"host": "127.0.0.1", "port": 5433, "dbname": "analytics", "username": "privex_connector"}


def _env(name: str) -> str | None:
    if os.environ.get(name):
        return os.environ[name]
    env = Path(__file__).resolve().parents[2] / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            if line.startswith(name + "="):
                return line.split("=", 1)[1].strip()
    return None


CONNECTOR_PW = _env("TARGET_PG_CONNECTOR_PASSWORD")
ADMIN_PW = _env("TARGET_PG_PASSWORD")


def _target_admin():
    return psycopg.connect(
        host="127.0.0.1", port=5433, dbname="analytics", user="target_admin", password=ADMIN_PW, connect_timeout=3, autocommit=True
    )


def _reachable() -> bool:
    if not CONNECTOR_PW or not ADMIN_PW:
        return False
    try:
        with _target_admin():
            return True
    except Exception:  # noqa: BLE001
        return False


pytestmark = pytest.mark.skipif(
    not _reachable(),
    reason="sample target database not running (docker compose --profile connectors up -d target-pg) or passwords missing in .env",
)


def _has(role: str, obj: str, priv: str) -> bool:
    with _target_admin() as c:
        return bool(c.execute("SELECT has_table_privilege(%s, %s, %s)", (role, obj, priv)).fetchone()[0])


@pytest.fixture(autouse=True)
def _clean_target():
    from app.core.ratelimit import api_write_limiter, auth_limiter

    auth_limiter.reset()
    api_write_limiter.reset()
    _reset_target()  # the container is shared with manual use, so start from a known state too
    yield
    _reset_target()


def _reset_target() -> None:
    # PostgreSQL only revokes privileges granted by the revoking role, so privileges the connector
    # granted must be revoked as the connector as well as the owner.
    with _target_admin() as c:
        for as_role in ("target_admin", "privex_connector"):
            c.execute(f"SET ROLE {as_role}")
            c.execute("REVOKE ALL ON ALL TABLES IN SCHEMA marts, staging FROM analyst_neha, engineer_rohan")
            c.execute("REVOKE USAGE ON SCHEMA marts, staging FROM analyst_neha, engineer_rohan")
            c.execute("RESET ROLE")


def _connect(admin, mode="read_only", password=None):
    return post(
        admin,
        "/api/connectors",
        {**TARGET, "database_id": "DB06", "password": password or CONNECTOR_PW, "mode": mode, "ssl_mode": "disable"},
    )


def _approved_grant(as_user, schema="marts", table="fct_transactions"):
    neha, karthik = as_user(NEHA), as_user(KARTHIK)
    body = {
        "database_id": "DB06",
        "schema_name": schema,
        "privileges": ["SELECT"],
        "duration_hours": 24,
        "justification": "Validate revenue numbers for the Q4 dashboard.",
    }
    if table:
        body["table_name"] = table
    rid = post(neha, "/api/requests", body).json()["id"]
    return post(karthik, f"/api/requests/{rid}/decision", {"approve": True}).json()["grantId"]


def test_connection_secret_never_exposed(as_user, db):
    admin = as_user(ADMIN)
    r = _connect(admin)
    assert r.status_code == 201
    body = r.json()
    assert "password" not in body and body["hasSecret"] is True
    raw = db.execute(text("SELECT secret_ciphertext FROM db_connections")).scalar()
    assert CONNECTOR_PW.encode() not in bytes(raw)
    blob = " ".join(str(x) for x in db.execute(text("SELECT resource, details, new_state FROM audit_events")).all())
    assert CONNECTOR_PW not in blob
    assert CONNECTOR_PW not in str(admin.get("/api/connectors").json())


def test_test_and_discover_read_only(as_user):
    admin = as_user(ADMIN)
    cid = _connect(admin).json()["id"]
    t = post(admin, f"/api/connectors/{cid}/test").json()
    assert t["ok"] and t["currentUser"] == "privex_connector" and t["isSuperuser"] is False and t["warnings"] == []
    d = post(admin, f"/api/connectors/{cid}/discover").json()
    assert {"schema": "marts", "table": "fct_transactions"} in d["tables"]
    assert any(r["role"] == "analyst_neha" for r in d["roles"])
    assert any(g["grantee"] == "reporting_ro" and g["table"] == "revenue_daily" for g in d["tableGrants"])


def test_repointing_a_connection_resets_trust(as_user, db):
    from tests.helpers import csrf

    admin, karthik = as_user(ADMIN), as_user(KARTHIK)
    cid = _connect(admin, mode="managed").json()["id"]
    assert post(admin, f"/api/connectors/{cid}/test").json()["ok"]
    # Only administrators may move a connection; the owner may not.
    assert karthik.patch(f"/api/connectors/{cid}", json={"host": "db.elsewhere.test"}, headers=csrf(karthik)).status_code == 403
    assert admin.patch(f"/api/connectors/{cid}", json={"host": "bad host!"}, headers=csrf(admin)).status_code == 422
    r = admin.patch(f"/api/connectors/{cid}", json={"host": "localhost"}, headers=csrf(admin))
    assert r.status_code == 200, r.text
    c = r.json()
    assert c["host"] == "localhost" and c["status"] == "untested" and c["mode"] == "read_only"  # must be re-tested and re-allowed
    db.expire_all()
    last = db.execute(text("SELECT action, new_state FROM audit_events ORDER BY seq DESC LIMIT 1")).one()
    assert last[0] == "DB_CONNECTION_UPDATED" and "host 127.0.0.1 → localhost" in last[1] and "read_only" in last[1]


def test_wrong_password_reported_without_secret(as_user):
    admin = as_user(ADMIN)
    cid = _connect(admin, password="definitely-wrong-password").json()["id"]  # noqa: S106  (deliberately wrong)
    t = post(admin, f"/api/connectors/{cid}/test").json()
    assert t["ok"] is False and t["error"] and "definitely-wrong-password" not in t["error"]


def test_full_grant_lifecycle_against_real_postgres(as_user, db):
    admin, karthik = as_user(ADMIN), as_user(KARTHIK)
    cid = _connect(admin).json()["id"]
    gid = _approved_grant(as_user)
    assert not _has("analyst_neha", "marts.fct_transactions", "SELECT")  # approving in PRIVEX changed nothing in the database

    plan = post(karthik, "/api/connector-operations", {"grant_id": gid, "kind": "grant", "target_role": "analyst_neha"})
    assert plan.status_code == 201, plan.text
    op = plan.json()
    assert op["status"] == "planned" and 'GRANT SELECT ON TABLE "marts"."fct_transactions" TO "analyst_neha"' in op["statements"]
    assert post(karthik, f"/api/connector-operations/{op['id']}/decision", {"approve": True}).status_code == 403  # own plan
    assert post(admin, f"/api/connector-operations/{op['id']}/execute", {"confirm": True}).status_code == 409  # not approved yet
    assert post(admin, f"/api/connector-operations/{op['id']}/decision", {"approve": True, "comment": "Matches REQ"}).status_code == 200

    # Read-only connection refuses execution; explicit confirmation required.
    assert post(admin, f"/api/connector-operations/{op['id']}/execute", {"confirm": True}).status_code == 422
    admin.patch(f"/api/connectors/{cid}", json={"mode": "managed"}, headers={"X-CSRF-Token": admin.cookies.get("privex_csrf")})
    assert post(admin, f"/api/connector-operations/{op['id']}/execute", {"confirm": False}).status_code == 422
    r = post(admin, f"/api/connector-operations/{op['id']}/execute", {"confirm": True})
    assert r.status_code == 200 and r.json()["status"] == "verified", r.text
    assert _has("analyst_neha", "marts.fct_transactions", "SELECT")

    # Revoke in PRIVEX, then remove it from the database.
    assert post(karthik, f"/api/grants/{gid}/revoke", {"reason": "Dashboard validated."}).status_code == 200
    rv = post(karthik, "/api/connector-operations", {"grant_id": gid, "kind": "revoke", "target_role": "analyst_neha"}).json()
    post(admin, f"/api/connector-operations/{rv['id']}/decision", {"approve": True})
    r = post(admin, f"/api/connector-operations/{rv['id']}/execute", {"confirm": True})
    assert r.json()["status"] == "verified"
    assert not _has("analyst_neha", "marts.fct_transactions", "SELECT")
    acts = [a for (a,) in db.execute(text("SELECT action FROM audit_events WHERE action LIKE 'DB_%' ORDER BY seq")).all()]
    assert acts.count("DB_OPERATION_EXECUTED") == 2 and acts.count("DB_OPERATION_VERIFIED") == 2


def test_high_risk_schema_wide_needs_typed_confirmation(as_user):
    admin, karthik = as_user(ADMIN), as_user(KARTHIK)
    _connect(admin, mode="managed")
    gid = _approved_grant(as_user, schema="staging", table=None)
    op = post(karthik, "/api/connector-operations", {"grant_id": gid, "kind": "grant", "target_role": "engineer_rohan"}).json()
    assert op["highRisk"] is True and any("ALL TABLES IN SCHEMA" in s for s in op["statements"])
    post(admin, f"/api/connector-operations/{op['id']}/decision", {"approve": True})
    assert post(admin, f"/api/connector-operations/{op['id']}/execute", {"confirm": True}).status_code == 422
    r = post(admin, f"/api/connector-operations/{op['id']}/execute", {"confirm": True, "confirm_text": f"EXECUTE {op['id']}"})
    assert r.json()["status"] == "verified" and _has("engineer_rohan", "staging.raw_events", "SELECT")


def test_refuses_dangerous_targets_and_injection(as_user):
    admin, karthik = as_user(ADMIN), as_user(KARTHIK)
    _connect(admin)
    gid = _approved_grant(as_user)
    for role in ("target_admin", "public", "privex_connector", "no_such_role"):
        r = post(karthik, "/api/connector-operations", {"grant_id": gid, "kind": "grant", "target_role": role})
        assert r.status_code == 422, role
    assert (
        post(
            karthik,
            "/api/connector-operations",
            {"grant_id": gid, "kind": "grant", "target_role": 'x"; DROP TABLE marts.dim_customers; --'},
        ).status_code
        == 422
    )
    with _target_admin() as c:
        assert c.execute("SELECT count(*) FROM information_schema.tables WHERE table_name='dim_customers'").fetchone()[0] == 1


def test_unsupported_privileges_and_engines(as_user):
    admin = as_user(ADMIN)
    r = post(
        admin, "/api/connectors", {**TARGET, "database_id": "DB02", "password": "x", "ssl_mode": "disable"}
    )  # payments-gateway is Oracle
    assert r.status_code == 422 and "not supported" in r.json()["error"]["message"]
    caps = admin.get("/api/connectors/capabilities").json()
    assert caps["PostgreSQL"]["status"] == "implemented" and caps["Oracle"]["status"].startswith("designed")


def test_connector_endpoints_are_restricted(as_user):
    admin, rahul = as_user(ADMIN), as_user(RAHUL)
    cid = _connect(admin).json()["id"]
    assert rahul.get("/api/connectors").json() == []
    assert post(rahul, f"/api/connectors/{cid}/test").status_code == 403
    assert post(rahul, f"/api/connectors/{cid}/discover").status_code == 403
    assert post(rahul, "/api/connectors", {**TARGET, "database_id": "DB06", "password": "x"}).status_code == 403


# ---------------------------------------------------------------- Phase 12: expiry removes access from the database


def _applied_managed_grant(as_user):
    admin, karthik = as_user(ADMIN), as_user(KARTHIK)
    cid = _connect(admin, mode="managed").json()["id"]
    gid = _approved_grant(as_user)
    op = post(karthik, "/api/connector-operations", {"grant_id": gid, "kind": "grant", "target_role": "analyst_neha"}).json()
    assert post(admin, f"/api/connector-operations/{op['id']}/decision", {"approve": True}).status_code == 200
    assert post(admin, f"/api/connector-operations/{op['id']}/execute", {"confirm": True}).json()["status"] == "verified"
    assert _has("analyst_neha", "marts.fct_transactions", "SELECT")
    return admin, cid, gid


def _expire(db, gid: str) -> None:
    db.execute(text("UPDATE access_grants SET expires_at = now() - interval '1 minute' WHERE id = :g"), {"g": gid})
    db.commit()


def test_expiry_revokes_the_privilege_in_the_database(as_user, db):
    from app.jobs.scheduler import run_jobs_once

    _admin, _cid, gid = _applied_managed_grant(as_user)
    _expire(db, gid)
    res = run_jobs_once()
    assert res["grant_expiry"] >= 1 and res["expiry_revocation"] == 1, res
    assert not _has("analyst_neha", "marts.fct_transactions", "SELECT")  # checked directly in PostgreSQL
    db.expire_all()
    op = db.execute(
        text("SELECT status, requested_by, approved_by FROM connector_operations WHERE grant_id = :g AND kind = 'revoke'"), {"g": gid}
    ).one()
    assert tuple(op) == ("verified", "system", "policy:expiry")
    acts = [a for (a,) in db.execute(text("SELECT action FROM audit_events ORDER BY seq")).all()]
    assert "ACCESS_EXPIRED" in acts and "DB_AUTO_REVOKED" in acts
    # Idempotent: the next run finds nothing to do.
    assert run_jobs_once()["expiry_revocation"] == 0


def test_failed_expiry_revocation_raises_a_critical_incident(as_user, db, monkeypatch):
    from app.adapters.base import AdapterError
    from app.adapters.postgres import PostgresAdapter
    from app.jobs.scheduler import run_jobs_once

    _admin, _cid, gid = _applied_managed_grant(as_user)
    _expire(db, gid)

    def broken(self, cfg, kind, spec):  # type: ignore[no-untyped-def]
        raise AdapterError("simulated: target database unreachable")

    monkeypatch.setattr(PostgresAdapter, "execute", broken)
    run_jobs_once()
    assert _has("analyst_neha", "marts.fct_transactions", "SELECT")  # still there: the incident must say so
    db.expire_all()
    assert (
        db.execute(text("SELECT status FROM connector_operations WHERE grant_id = :g AND kind = 'revoke'"), {"g": gid}).scalar() == "failed"
    )
    note = db.execute(
        text("SELECT severity, recipient_id FROM notifications WHERE dedupe_key = :k"), {"k": f"auto-revoke-failed:{gid}"}
    ).all()
    assert note and all(sev == "critical" for sev, _ in note)
    f = db.execute(text("SELECT severity, status FROM risk_findings WHERE key = :k"), {"k": f"revocation_failed:{gid}"}).one()
    assert tuple(f) == ("Critical", "Open")
    # A retry within 15 minutes is not attempted; once the fault is fixed and the window passed, it succeeds.
    assert run_jobs_once()["expiry_revocation"] == 0
    monkeypatch.undo()
    db.execute(text("UPDATE connector_operations SET updated_at = now() - interval '20 minutes' WHERE grant_id = :g"), {"g": gid})
    db.commit()
    assert run_jobs_once()["expiry_revocation"] == 1
    assert not _has("analyst_neha", "marts.fct_transactions", "SELECT")
    db.expire_all()
    assert db.execute(text("SELECT status FROM risk_findings WHERE key = :k"), {"k": f"revocation_failed:{gid}"}).scalar() == "Remediated"


def test_expiry_on_a_read_only_connection_is_reported_not_ignored(as_user, db):
    from app.jobs.scheduler import run_jobs_once
    from tests.helpers import csrf

    admin, cid, gid = _applied_managed_grant(as_user)
    admin.patch(f"/api/connectors/{cid}", json={"mode": "read_only"}, headers=csrf(admin))
    _expire(db, gid)
    run_jobs_once()
    assert _has("analyst_neha", "marts.fct_transactions", "SELECT")
    db.expire_all()
    f = db.execute(text("SELECT severity, status, description FROM risk_findings WHERE key = :k"), {"k": f"revocation_failed:{gid}"}).one()
    assert f[0] == "Critical" and f[1] == "Open" and "read-only" in f[2]


def test_auto_revoke_can_be_turned_off_by_policy(as_user, db):
    from app.jobs.scheduler import run_jobs_once
    from tests.helpers import csrf

    admin, _cid, gid = _applied_managed_grant(as_user)
    r = admin.patch("/api/org", json={"settings": {"auto_revoke_on_expiry": False}}, headers=csrf(admin))
    assert r.status_code == 200, r.text
    _expire(db, gid)
    assert run_jobs_once()["expiry_revocation"] == 0
    assert _has("analyst_neha", "marts.fct_transactions", "SELECT")
