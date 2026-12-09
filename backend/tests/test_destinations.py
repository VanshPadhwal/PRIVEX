"""Strict connector destination approval (docs/CONNECTOR_DESTINATION_APPROVAL_DESIGN.md).

Every connector destination needs an approval of the connection's own organisation, for the same
engine and port; hard-blocked destinations are refused regardless; DNS is re-resolved and vetted
on every attempt; the vetted IP is pinned while TLS keeps verifying the host name.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import create_engine, text

from tests.helpers import ADMIN, VIKRAM, approve_destination, csrf, post
from tests.test_connectors import ADMIN_PW, _env

TLS_DIR = Path(__file__).resolve().parents[2] / "deploy" / "tls-test"


@pytest.fixture
def net(monkeypatch):  # type: ignore[no-untyped-def]
    from app.core import netguard
    from app.core.config import get_settings

    def configure(private: list[str], loopback: bool = False) -> None:
        s = get_settings()
        monkeypatch.setattr(s, "connector_private_networks", private)
        monkeypatch.setattr(s, "connector_allow_loopback_for_tests", loopback)
        monkeypatch.setattr(s, "infrastructure_networks", [])
        netguard.reset_cache()

    yield configure
    netguard.reset_cache()


@pytest.fixture
def dns(monkeypatch):  # type: ignore[no-untyped-def]
    """Controlled DNS: maps names to answers and counts lookups (rebinding scenarios)."""
    from app.core import netguard

    answers: dict[str, list[str]] = {}
    calls: list[str] = []
    real = netguard.resolve

    def fake(host: str, port: int):  # type: ignore[no-untyped-def]
        if host in answers:
            calls.append(host)
            return [netguard.to_ip(a) for a in answers[host]]
        return real(host, port)

    monkeypatch.setattr(netguard, "resolve", fake)
    return answers, calls


def _vet(db, host, port=5432, engine="PostgreSQL"):  # type: ignore[no-untyped-def]
    from app.services.destinations import vet

    return vet(db, engine=engine, host=host, port=port)


def _code(db, host, port=5432, engine="PostgreSQL") -> str:  # type: ignore[no-untyped-def]
    from app.core.netguard import DestinationError

    with pytest.raises(DestinationError) as e:
        _vet(db, host, port, engine)
    return e.value.code


# ---------------------------------------------------------------- matching rules


def test_public_ip_requires_approval_for_the_exact_engine_and_port(demo, db, net):
    net([])
    assert _code(db, "93.184.216.34") == "destination_not_approved"
    approve_destination(db, kind="ip", value="93.184.216.34", port=5432)
    assert _vet(db, "93.184.216.34").ip == "93.184.216.34"
    assert _code(db, "93.184.216.34", port=5433) == "destination_not_approved"  # wrong port
    assert _code(db, "93.184.216.34", engine="MySQL") == "destination_not_approved"  # wrong engine
    assert _code(db, "93.184.216.35") == "destination_not_approved"  # neighbouring address


def test_public_hostname_requires_approval(demo, db, net, dns):
    answers, _ = dns
    net([])
    answers["db.customer-cloud.test"] = ["93.184.216.34", "2606:2800:220:1::1"]
    assert _code(db, "db.customer-cloud.test") == "destination_not_approved"
    approve_destination(db, kind="hostname", value="db.customer-cloud.test", port=5432)
    v = _vet(db, "DB.Customer-Cloud.test.")  # normalised: case and trailing dot
    assert v.ip in ("93.184.216.34", "2606:2800:220:1::1")
    assert _code(db, "db.customer-cloud.test", port=6432) == "destination_not_approved"
    assert _code(db, "other.customer-cloud.test") in ("destination_not_approved", "destination_unresolvable")


def test_private_destinations_need_the_operator_ceiling_and_an_approval(demo, db, net):
    from app.core.errors import PolicyViolation
    from app.services.authz import Principal
    from app.services.destinations import request

    net(["10.20.0.0/16"])
    assert _code(db, "10.20.1.5") == "destination_not_approved"
    approve_destination(db, kind="ip", value="10.20.1.5", port=5432)
    assert _vet(db, "10.20.1.5").ip == "10.20.1.5"
    approve_destination(db, kind="cidr", value="10.20.8.0/24", port=5432)
    assert _vet(db, "10.20.8.77").ip == "10.20.8.77"
    assert _code(db, "10.30.0.1") == "destination_outside_private_ceiling"
    owner = Principal(1, ADMIN, "Admin", "org_owner")
    for kind, value in (("cidr", "10.0.0.0/8"), ("cidr", "8.8.8.0/24"), ("cidr", "10.30.0.0/24"), ("ip", "10.30.0.1")):
        with pytest.raises(PolicyViolation) as e:
            request(db, owner, engine="PostgreSQL", kind=kind, value=value, port=5432, justification="x" * 25, ip=None)
        assert e.value.code == "approval_scope_invalid", value  # too broad / public / outside the ceiling


def test_dns_rebinding_and_mixed_answers_are_refused(demo, db, net, dns):
    answers, calls = dns
    net(["10.20.0.0/16"])
    approve_destination(db, kind="hostname", value="db.rebind.test", port=5432)
    answers["db.rebind.test"] = ["93.184.216.34"]
    assert _vet(db, "db.rebind.test").ip == "93.184.216.34"
    # The name now points inside the network: an approved public name does not cover private space.
    answers["db.rebind.test"] = ["10.20.3.3"]
    assert _code(db, "db.rebind.test") == "destination_not_approved"
    # Mixed answers are refused outright.
    answers["db.rebind.test"] = ["93.184.216.34", "10.20.3.3"]
    assert _code(db, "db.rebind.test") == "destination_mixed_dns"
    # A hard-blocked answer poisons the whole name.
    answers["db.rebind.test"] = ["93.184.216.34", "169.254.169.254"]
    assert _code(db, "db.rebind.test") == "destination_blocked"
    # Re-resolved on every attempt (no caching between attempts).
    assert calls.count("db.rebind.test") == 4


def test_private_hostname_needs_private_coverage(demo, db, net, dns):
    answers, _ = dns
    net(["10.20.0.0/16"])
    answers["pg.internal.test"] = ["10.20.4.4"]
    approve_destination(db, kind="hostname", value="pg.internal.test", port=5432)
    assert _code(db, "pg.internal.test") == "destination_not_approved"
    approve_destination(db, kind="cidr", value="10.20.4.0/24", port=5432)
    assert _vet(db, "pg.internal.test").ip == "10.20.4.4"


def test_pending_rejected_and_revoked_entries_do_not_match(demo, db, net):
    net([])
    db.execute(
        text(
            "INSERT INTO connector_destinations (engine, kind, value, port, status, justification, requested_by, decided_by, decided_at, revoked_by, revoked_at) "
            "VALUES ('PostgreSQL','ip','93.184.216.40',5432,'pending','j','E002',NULL,NULL,NULL,NULL),"
            "('PostgreSQL','ip','93.184.216.41',5432,'rejected','j','E002','E001',now(),NULL,NULL),"
            "('PostgreSQL','ip','93.184.216.42',5432,'revoked','j','E002','E001',now(),'E001',now())"
        )
    )
    db.commit()
    assert _code(db, "93.184.216.40") == "destination_pending"
    assert _code(db, "93.184.216.41") == "destination_rejected"
    assert _code(db, "93.184.216.42") == "destination_revoked"


# ---------------------------------------------------------------- tenant scoping


def test_another_organisations_approval_never_applies(demo, db, net, fresh_db_url):
    from app.core.netguard import DestinationError
    from app.services.destinations import vet

    net([])
    eng = create_engine(fresh_db_url)  # owner connection: write organisation B's approval directly
    with eng.begin() as c:
        b = c.execute(text("INSERT INTO organizations (name, slug) VALUES ('Other Co', 'other-co') RETURNING id")).scalar()
        c.execute(
            text(
                "INSERT INTO connector_destinations (org_id, engine, kind, value, port, status, justification, requested_by, decided_by, decided_at) "
                "VALUES (:b, 'PostgreSQL', 'ip', '93.184.216.34', 5432, 'approved', 'j', 'X1', 'X2', now())"
            ),
            {"b": b},
        )
    eng.dispose()
    with pytest.raises(DestinationError) as e:
        vet(db, engine="PostgreSQL", host="93.184.216.34", port=5432)
    assert e.value.code == "destination_not_approved"
    # Row-level security: the runtime role does not even see the other organisation's entry.
    assert db.execute(text("SELECT count(*) FROM connector_destinations")).scalar() == 0


# ---------------------------------------------------------------- approval lifecycle over the API


def test_request_approve_modify_revoke_lifecycle(as_user, db, net):
    net(["127.0.0.1/32"], loopback=True)
    db.execute(text("UPDATE user_accounts SET app_role = 'db_admin' WHERE employee_id = :e"), {"e": VIKRAM})
    db.commit()
    owner, dba = as_user(ADMIN), as_user(VIKRAM)
    body = {"engine": "PostgreSQL", "kind": "ip", "value": "127.0.0.1", "port": 5433, "justification": "Sample analytics database for QA."}
    r = post(dba, "/api/org/connector-destinations", body)
    assert r.status_code == 201, r.text
    dest = r.json()
    assert dest["status"] == "pending"
    assert post(dba, f"/api/org/connector-destinations/{dest['id']}/decision", {"approve": True}).status_code == 403  # no owner rights
    assert post(dba, "/api/org/connector-destinations", body).status_code == 409  # duplicate
    # The owner approves (a different person from the requester).
    r = post(owner, f"/api/org/connector-destinations/{dest['id']}/decision", {"approve": True, "comment": "Verified with the DBA."})
    assert r.status_code == 200 and r.json()["status"] == "approved"
    conn = {"database_id": "DB06", "host": "127.0.0.1", "port": 5433, "dbname": "analytics", "username": "privex_connector",
            "password": _env("TARGET_PG_CONNECTOR_PASSWORD") or "unused-password-123", "mode": "read_only", "ssl_mode": "disable"}  # fmt: skip
    cid = post(owner, "/api/connectors", conn).json()["id"]
    assert post(owner, f"/api/connectors/{cid}/test").status_code == 200
    # Modifying sends it back to pending: the connection stops working until re-approved.
    r = owner.patch(f"/api/org/connector-destinations/{dest['id']}", json={**body, "port": 5433, "justification": "Port confirmed again by DBA."},
                    headers=csrf(owner))  # fmt: skip
    assert r.status_code == 200 and r.json()["status"] == "pending"
    r = post(owner, f"/api/connectors/{cid}/test")
    assert r.status_code == 422 and r.json()["error"]["code"] == "destination_pending"
    # The owner modified it, so the owner may not approve it now; the DBA cannot (no owner rights).
    assert post(owner, f"/api/org/connector-destinations/{dest['id']}/decision", {"approve": True}).status_code == 403
    # Revocation stops connections immediately.
    db.execute(text("UPDATE user_accounts SET app_role = 'org_owner' WHERE employee_id = :e"), {"e": VIKRAM})
    db.commit()
    dba2 = as_user(VIKRAM)  # signs in again as an owner
    assert post(dba2, f"/api/org/connector-destinations/{dest['id']}/decision", {"approve": True}).status_code == 200
    assert post(owner, f"/api/connectors/{cid}/test").status_code == 200
    assert post(dba2, f"/api/org/connector-destinations/{dest['id']}/revoke", {"comment": "Database retired."}).status_code == 200
    r = post(owner, f"/api/connectors/{cid}/test")
    assert r.status_code == 422 and r.json()["error"]["code"] == "destination_revoked"
    acts = [a for (a,) in db.execute(text("SELECT action FROM audit_events ORDER BY seq")).all()]
    for a in ("DESTINATION_REQUESTED", "DESTINATION_APPROVED", "DESTINATION_MODIFIED", "DESTINATION_REVOKED", "DB_CONNECTION_ATTEMPT"):
        assert a in acts, a
    assert owner.get("/api/audit/verify").json()["ok"] is True
    # Rejection needs a reason and is recorded.
    r2 = post(dba2, "/api/org/connector-destinations", {**body, "value": "127.0.0.1", "port": 6543})
    assert post(owner, f"/api/org/connector-destinations/{r2.json()['id']}/decision", {"approve": False}).status_code == 422
    assert (
        post(owner, f"/api/org/connector-destinations/{r2.json()['id']}/decision", {"approve": False, "comment": "Not needed."}).json()[
            "status"
        ]
        == "rejected"
    )


def test_requests_for_blocked_destinations_are_refused_with_reasons(as_user, net):
    net(["10.20.0.0/16"])
    owner = as_user(ADMIN)
    base = {"engine": "PostgreSQL", "port": 5432, "justification": "Customer database reachable over peering."}
    r = post(owner, "/api/org/connector-destinations", {**base, "kind": "ip", "value": "169.254.169.254"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "destination_blocked"
    r = post(owner, "/api/org/connector-destinations", {**base, "kind": "cidr", "value": "0.0.0.0/0"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "approval_scope_invalid"
    r = post(owner, "/api/org/connector-destinations", {**base, "kind": "hostname", "value": "not a host"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "destination_invalid"


def test_destinations_are_invisible_to_other_organisations_over_the_api(as_user, db, net):
    from fastapi.testclient import TestClient

    from app.main import create_app

    net([])
    approve_destination(db, kind="ip", value="93.184.216.34", port=5432)
    dest_id = db.execute(text("SELECT id FROM connector_destinations")).scalar()
    with TestClient(create_app(), base_url="http://testserver") as other:
        assert other.post("/api/orgs/register", json={"organization_name": "Other Co", "slug": "other-co", "owner_name": "Oli Other",
                                                       "owner_email": "oli@other.test", "password": "Other-Owner-Pass-42"}).status_code == 201  # fmt: skip
        assert other.get("/api/org/connector-destinations").json() == []
        assert post(other, f"/api/org/connector-destinations/{dest_id}/revoke", {"comment": "x"}).status_code == 404
        assert post(other, f"/api/org/connector-destinations/{dest_id}/decision", {"approve": True}).status_code == 404


# ---------------------------------------------------------------- upgrade path


def test_existing_connections_fail_closed_until_approved(as_user, db, net):
    from app.core.crypto import encrypt
    from app.jobs.scheduler import run_jobs_once
    from app.models import DbConnection

    net(["127.0.0.1/32"], loopback=True)
    owner = as_user(ADMIN)
    c = DbConnection(database_id="DB06", adapter="PostgreSQL", host="127.0.0.1", port=5433, dbname="analytics", username="privex_connector",
                     secret_ciphertext=encrypt("x" * 16), ssl_mode="disable", mode="read_only", status="ok", created_by=ADMIN)  # fmt: skip
    db.add(c)  # a connection saved before destination approval existed
    db.commit()
    r = post(owner, f"/api/connectors/{c.id}/test")
    assert r.status_code == 422 and r.json()["error"]["code"] == "destination_not_approved"
    assert run_jobs_once()["destination_backfill"] == 1
    assert run_jobs_once()["destination_backfill"] == 0  # idempotent
    row = db.execute(text("SELECT status, requested_by, value, port FROM connector_destinations")).one()
    assert tuple(row) == ("pending", "system:migration", "127.0.0.1", 5433)  # requested, never auto-approved
    r = post(owner, f"/api/connectors/{c.id}/test")
    assert r.status_code == 422 and r.json()["error"]["code"] == "destination_pending"
    # An owner approves it (the requester was the system, so any owner may decide).
    dest_id = db.execute(text("SELECT id FROM connector_destinations")).scalar()
    assert post(owner, f"/api/org/connector-destinations/{dest_id}/decision", {"approve": True}).status_code == 200
    assert post(owner, f"/api/connectors/{c.id}/test").status_code == 200


# ---------------------------------------------------------------- TLS: pinning keeps host-name verification


def _tls_target_up() -> bool:
    if not ADMIN_PW or not (TLS_DIR / "ca.crt").exists():
        return False
    try:
        import psycopg

        with psycopg.connect(host="127.0.0.1", port=5434, dbname="analytics", user="target_admin", password=ADMIN_PW, connect_timeout=3):
            return True
    except Exception:  # noqa: BLE001
        return False


@pytest.mark.skipif(
    not _tls_target_up(),
    reason="TLS sample target not running (sh deploy/make-test-tls.sh; docker compose --profile connectors up -d target-pg-tls)",
)
def test_pinned_connection_still_verifies_the_tls_host_name(demo, db, net, dns, monkeypatch):
    from app.adapters.postgres import PostgresAdapter
    from app.core.crypto import encrypt
    from app.models import DbConnection
    from app.services.connectors import _connect_cfg

    answers, _ = dns
    net(["127.0.0.1/32"], loopback=True)
    monkeypatch.setenv("PGSSLROOTCERT", str(TLS_DIR / "ca.crt"))
    approve_destination(db, kind="ip", value="127.0.0.1", port=5434)
    results = {}
    for name in ("pg-tls.privex.test", "wrong-name.privex.test"):  # both resolve to the same pinned IP
        answers[name] = ["127.0.0.1"]
        approve_destination(db, kind="hostname", value=name, port=5434)
        c = DbConnection(database_id="DB06", adapter="PostgreSQL", host=name, port=5434, dbname="analytics", username="target_admin",
                         secret_ciphertext=encrypt(ADMIN_PW), ssl_mode="verify-full", mode="read_only", status="untested", created_by=ADMIN)  # fmt: skip
        db.add(c)
        db.commit()
        cfg = _connect_cfg(db, c, actor=ADMIN, purpose="test")
        assert cfg.hostaddr == "127.0.0.1" and cfg.host == name and cfg.ssl_mode == "verify-full"
        results[name] = PostgresAdapter().test_connection(cfg)
        db.delete(c)
        db.commit()
    assert results["pg-tls.privex.test"].ok is True  # certificate matches the host name
    bad = results["wrong-name.privex.test"]
    assert bad.ok is False and "does not match host name" in (bad.error or "")  # verification was not disabled by pinning


# ---------------------------------------------------------------- revocation fails closed without approval


__all__ = ["VIKRAM"]
