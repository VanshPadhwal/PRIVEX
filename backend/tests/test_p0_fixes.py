"""P0 fixes from the 9 Dec 2026 audit (docs/audit/SECURITY_AUDIT.md S1, S3, S4), updated for strict
connector destination approval (docs/CONNECTOR_DESTINATION_APPROVAL_DESIGN.md).

* S1 SSRF: hard-blocked destinations are refused whatever any organisation approves; nothing else
  is reachable without an approval (see also test_destinations.py).
* S3 Job history is per organisation (row-level secured).
* S4 Grants revoked in PRIVEX are removed from the database automatically (test_connectors.py).
"""

from __future__ import annotations

import pytest
from sqlalchemy import text

from tests.helpers import ADMIN, approve_destination, csrf, post


@pytest.fixture
def net(monkeypatch):  # type: ignore[no-untyped-def]
    """Configure the operator settings for one test (private ceiling, loopback switch)."""
    from app.core import netguard
    from app.core.config import get_settings

    def configure(private: list[str], loopback: bool = False, infrastructure: list[str] | None = None) -> None:
        s = get_settings()
        monkeypatch.setattr(s, "connector_private_networks", private)
        monkeypatch.setattr(s, "connector_allow_loopback_for_tests", loopback)
        monkeypatch.setattr(s, "infrastructure_networks", infrastructure or [])
        netguard.reset_cache()

    yield configure
    netguard.reset_cache()


# ---------------------------------------------------------------- S1 hard blocks (no approval can override)


@pytest.mark.parametrize(
    ("host", "category"),
    [
        ("169.254.169.254", "metadata"),  # cloud metadata (link-local)
        ("fd00:ec2::254", "metadata"),  # AWS IPv6 metadata
        ("100.100.100.200", "metadata"),  # Alibaba metadata
        ("168.63.129.16", "metadata"),  # Azure wire server (a public address)
        ("fe80::1", "link_local"),
        ("169.254.10.10", "link_local"),
        ("224.0.0.1", "multicast"),
        ("ff02::1", "multicast"),
        ("0.0.0.0", "unspecified"),  # noqa: S104 - unspecified address under test
        ("255.255.255.255", "broadcast"),
        ("240.0.0.1", "reserved"),
        ("127.0.0.1", "loopback"),  # loopback, test switch off
        ("::1", "loopback"),
        ("::ffff:127.0.0.1", "loopback"),  # IPv4-mapped loopback
    ],
)
def test_hard_blocked_destinations_are_refused_even_when_approved(demo, db, net, host, category):
    from app.core.netguard import DestinationError
    from app.services.destinations import vet

    net(["10.0.0.0/8"], loopback=False)
    # Port 6543: not PRIVEX's own database port, so the category under test is what blocks it.
    approve_destination(db, kind="ip", value=host, port=6543)  # a (forged) approval row must not help
    with pytest.raises(DestinationError) as e:
        vet(db, engine="PostgreSQL", host=host, port=6543)
    assert e.value.code == "destination_blocked" and e.value.details["category"] == category


def test_privex_infrastructure_is_always_refused(demo, db, net, fresh_db_url):
    from sqlalchemy.engine import make_url

    from app.core.netguard import DestinationError
    from app.services.destinations import vet

    own_port = make_url(fresh_db_url).port or 5432
    net(["127.0.0.0/8", "::1/128", "172.28.0.0/24"], loopback=True, infrastructure=["172.28.0.0/24"])
    for host, port in (("127.0.0.1", own_port), ("::1", own_port), ("172.28.0.5", 5432)):
        approve_destination(db, kind="ip", value=host, port=port)
        with pytest.raises(DestinationError) as e:
            vet(db, engine="PostgreSQL", host=host, port=port)
        assert e.value.details["category"] == "infrastructure", host
    # Same loopback host, another service, approved and inside the ceiling: allowed.
    approve_destination(db, kind="ip", value="127.0.0.1", port=5433)
    assert vet(db, engine="PostgreSQL", host="127.0.0.1", port=5433).ip == "127.0.0.1"


def test_unresolvable_and_invalid_hosts_are_refused(demo, db, net):
    from app.core.netguard import DestinationError
    from app.services.destinations import vet

    net([])
    with pytest.raises(DestinationError) as e:
        vet(db, engine="PostgreSQL", host="no-such-host.invalid", port=5432)
    assert e.value.code == "destination_unresolvable"
    with pytest.raises(DestinationError) as e:
        vet(db, engine="PostgreSQL", host="bad host!", port=5432)
    assert e.value.code == "destination_invalid"


def test_api_refuses_and_audits_hard_blocked_targets_at_save(as_user, db):
    admin = as_user(ADMIN)
    body = {"database_id": "DB06", "host": "169.254.169.254", "port": 80, "dbname": "x", "username": "privex_connector",
            "password": "Unused-Password-123", "mode": "read_only", "ssl_mode": "disable"}  # fmt: skip
    r = post(admin, "/api/connectors", body)
    assert r.status_code == 422 and r.json()["error"]["code"] == "destination_blocked"
    assert {"field": "category", "message": "metadata"} in r.json()["error"]["details"]
    assert db.execute(text("SELECT count(*) FROM db_connections")).scalar() == 0
    assert db.execute(text("SELECT count(*) FROM audit_events WHERE action = 'DB_CONNECTION_TARGET_REFUSED'")).scalar() == 1


def test_stored_connection_is_rechecked_on_every_use(as_user, db, net):
    """Approval is evaluated per attempt: removing it (or the operator ceiling) stops a saved connection."""
    admin = as_user(ADMIN)
    net(["127.0.0.1/32"], loopback=True)
    body = {"database_id": "DB06", "host": "127.0.0.1", "port": 5433, "dbname": "analytics", "username": "privex_connector",
            "password": "Unused-Password-123", "mode": "read_only", "ssl_mode": "disable"}  # fmt: skip
    r = post(admin, "/api/connectors", body)
    assert r.status_code == 201, r.text
    cid = r.json()["id"]
    r = post(admin, f"/api/connectors/{cid}/test")
    assert r.status_code == 422 and r.json()["error"]["code"] == "destination_not_approved"  # saved ≠ approved
    approve_destination(db, kind="ip", value="127.0.0.1", port=5433)
    assert post(admin, f"/api/connectors/{cid}/test").status_code == 200
    net([], loopback=True)  # the operator closes the private network
    r = post(admin, f"/api/connectors/{cid}/discover")
    assert r.status_code == 422 and r.json()["error"]["code"] == "destination_outside_private_ceiling"
    attempts = db.execute(text("SELECT new_state FROM audit_events WHERE action = 'DB_CONNECTION_ATTEMPT' ORDER BY seq")).scalars().all()
    assert attempts == ["refused", "allowed", "refused"]


def test_connector_probing_is_rate_limited_per_organisation(as_user, db, net, monkeypatch):
    from app.core.ratelimit import connector_probe_limiter

    # Each probe of a closed port can take seconds on some platforms; test the limit with a small window.
    monkeypatch.setattr(connector_probe_limiter, "limit", 3)
    admin = as_user(ADMIN)
    net(["127.0.0.1/32"], loopback=True)
    approve_destination(db, kind="ip", value="127.0.0.1", port=1)
    body = {"database_id": "DB06", "host": "127.0.0.1", "port": 1, "dbname": "analytics", "username": "privex_connector",
            "password": "Unused-Password-123", "mode": "read_only", "ssl_mode": "disable"}  # fmt: skip
    cid = post(admin, "/api/connectors", body).json()["id"]
    codes = [post(admin, f"/api/connectors/{cid}/test").status_code for _ in range(3)]
    assert codes == [200, 200, 429]  # creating the connection used the first of the 3 probes


def test_vetted_ip_is_pinned_and_host_kept_for_tls(demo, db, net, monkeypatch):
    from app.core import netguard
    from app.core.crypto import encrypt
    from app.models import DbConnection
    from app.services.connectors import _connect_cfg

    net(["127.0.0.1/32"], loopback=True)
    monkeypatch.setattr(netguard, "resolve", lambda host, port: [netguard.to_ip("127.0.0.1")])
    approve_destination(db, kind="hostname", value="db.customer.test", port=5433)
    approve_destination(db, kind="ip", value="127.0.0.1", port=5433)  # private answers need private coverage
    c = DbConnection(database_id="DB06", adapter="PostgreSQL", host="db.customer.test", port=5433, dbname="analytics", username="u",
                     secret_ciphertext=encrypt("x" * 12), ssl_mode="verify-full", mode="read_only", status="untested", created_by=ADMIN)  # fmt: skip
    db.add(c)
    db.commit()
    cfg = _connect_cfg(db, c, actor=ADMIN, purpose="test")
    assert (cfg.host, cfg.hostaddr, cfg.ssl_mode) == ("db.customer.test", "127.0.0.1", "verify-full")


# ---------------------------------------------------------------- S3 job history per organisation


def test_job_history_is_per_organisation(as_user, fresh_db_url):
    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine

    from app.jobs.scheduler import run_jobs_once
    from app.main import create_app

    a = as_user(ADMIN)
    with TestClient(create_app(), base_url="http://testserver") as b:
        r = b.post(
            "/api/orgs/register",
            json={
                "organization_name": "Job Co",
                "slug": "job-co",
                "owner_name": "Jo Owner",
                "owner_email": "jo@jobco.test",
                "password": "Job-Owner-Pass-0042",
            },  # fmt: skip
        )
        assert r.status_code == 201
        # A legacy, platform-wide row from before the fix must be visible to nobody.
        eng = create_engine(fresh_db_url)
        with eng.begin() as c:
            c.execute(text("INSERT INTO job_runs (job, ok, changed, error) VALUES ('legacy', false, 3, 'org 99: RuntimeError')"))
            ids = dict(c.execute(text("SELECT slug, id FROM organizations")).all())
        run_jobs_once()
        ha, hb = a.get("/api/system/jobs").json(), b.get("/api/system/jobs").json()
        assert ha and hb and not any(x["job"] == "legacy" for x in ha + hb)
        with eng.connect() as c:
            per_org = dict(c.execute(text("SELECT org_id, count(*) FROM job_runs WHERE job <> 'legacy' GROUP BY org_id")).all())
        eng.dispose()
        assert per_org[ids["test-org"]] == len(ha) and per_org[ids["job-co"]] == len(hb)
        assert all("org " not in (x["error"] or "") for x in ha + hb)


__all__ = ["csrf"]
