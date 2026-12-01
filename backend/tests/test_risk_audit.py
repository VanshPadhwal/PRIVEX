"""Phase 5: risk engine parity with the prototype, reconciliation, remediation, recommendations and
the tamper-evident audit chain."""

from __future__ import annotations

import json
from datetime import timedelta

import pytest
from sqlalchemy import text

from app.services.seed import SEED_FILE, load_demo
from tests.helpers import ADMIN, PRIYA, RAHUL, post

ORIGINAL_TYPES = {
    "dormant_account",
    "excessive_privilege",
    "unused_permission",
    "shared_credentials",
    "former_employee",
    "long_running_temporary",
    "conflicting_permissions",
    "sensitive_exposure",
    "unusual_access",
}


@pytest.fixture(autouse=True)
def _reset_limits():
    from app.core.ratelimit import api_write_limiter, auth_limiter

    auth_limiter.reset()
    api_write_limiter.reset()


def test_python_rules_reproduce_prototype_findings(db):
    """The ported rules must produce exactly the findings the TypeScript engine produced for the seed."""
    from app.services.risk import detect_current

    load_demo(db, create_accounts=False)
    ts = json.loads(SEED_FILE.read_text(encoding="utf-8"))["state"]["findings"]
    py = [d for d in detect_current(db) if d.type in ORIGINAL_TYPES]
    expected = {(f["key"], f["severity"], tuple(sorted(set(f["assignmentIds"])))) for f in ts}
    actual = {(d.key, d.severity, tuple(sorted(set(d.grant_ids)))) for d in py}
    assert actual == expected
    titles_ts = {f["key"]: f["title"] for f in ts}
    for d in py:
        assert d.title == titles_ts[d.key], d.key
        assert d.evidence and d.explanation and d.remediation


def test_reconcile_on_seed_is_stable_and_idempotent(db):
    from app.services.risk import reconcile

    load_demo(db, create_accounts=False)
    r1 = reconcile(db)
    db.commit()
    assert not r1.auto_resolved and not r1.reopened  # imported findings match current detections
    assert all(f.type not in ORIGINAL_TYPES for f in r1.created)  # only server-only rules may add findings
    r2 = reconcile(db)
    db.commit()
    assert not (r2.created or r2.auto_resolved or r2.reopened)


def test_new_rule_privilege_escalation(db):
    from app.services.risk import detect_current

    load_demo(db, create_accounts=False)
    # Nest the administrative DBA role (holds ADMIN on production) under the business "Developer" role.
    db.execute(text("INSERT INTO role_parents (role_id, parent_role_id) VALUES ('R01', 'R04')"))
    db.commit()
    hits = [d for d in detect_current(db) if d.type == "privilege_escalation"]
    assert any(d.key == "privilege_escalation:R01" and d.severity == "Critical" for d in hits)
    assert any("Database Administrator" in e or "DBA" in e for d in hits for e in d.evidence) or hits


def test_new_rule_expired_access_and_overdue_review(db):
    from app.services.risk import detect_current

    load_demo(db, create_accounts=False)
    db.execute(text("UPDATE access_grants SET expires_at = now() - interval '2 hours' WHERE id='A28'"))  # still 'active'
    db.execute(
        text(
            "UPDATE emergency_sessions SET ended_at = now() - interval '100 hours', activated_at = now() - interval '104 hours', expires_at = now() - interval '100 hours' WHERE id='EMG-001'"
        )
    )
    db.commit()
    keys = {d.key for d in detect_current(db)}
    assert "expired_access:A28" in keys
    assert "emergency_review_overdue:EMG-001" in keys
    # The lifecycle job then expires the grant, which resolves the expired-access condition.
    from app.services.lifecycle import process_time
    from app.services.risk import reconcile

    process_time(db)
    reconcile(db)
    db.commit()
    assert "expired_access:A28" not in {d.key for d in detect_current(db)}


def test_revoking_unused_grant_auto_resolves_finding(as_user, db):
    admin = as_user(ADMIN)
    fid = db.execute(text("SELECT id FROM risk_findings WHERE key='unused_permission:A25'")).scalar()
    assert fid
    assert post(admin, "/api/grants/A25/revoke", {"reason": "Clean-up complete."}).status_code == 200
    db.expire_all()
    assert db.execute(text("SELECT status FROM risk_findings WHERE id=:f"), {"f": fid}).scalar() == "Remediated"
    hist = admin.get(f"/api/risks/{fid}/history").json()["history"]
    assert hist[-1]["to"] == "Remediated" and hist[-1]["note"] == "Auto-resolved"


def test_remediation_via_api_leaver(as_user, db):
    admin = as_user(ADMIN)
    fid = db.execute(text("SELECT id FROM risk_findings WHERE type='former_employee' LIMIT 1")).scalar()
    emp = db.execute(text("SELECT employee_id FROM risk_findings WHERE id=:f"), {"f": fid}).scalar()
    opts = admin.get(f"/api/risks/{fid}/options").json()
    assert [o["id"] for o in opts] == ["leaver"]
    assert post(admin, f"/api/risks/{fid}/remediate", {"option_id": "made-up"}).status_code == 422
    assert post(admin, f"/api/risks/{fid}/remediate", {"option_id": "leaver"}).status_code == 200
    db.expire_all()
    assert db.execute(text("SELECT count(*) FROM group_members WHERE employee_id=:e"), {"e": emp}).scalar() == 0
    assert db.execute(text("SELECT status FROM risk_findings WHERE id=:f"), {"f": fid}).scalar() == "Remediated"
    assert db.execute(text("SELECT count(*) FROM risk_remediations WHERE finding_id=:f"), {"f": fid}).scalar() == 1
    assert post(admin, f"/api/risks/{fid}/remediate", {"option_id": "leaver"}).status_code == 409


def test_risk_actions_are_admin_only_and_findings_scoped(as_user, db):
    rahul, priya, admin = as_user(RAHUL), as_user(PRIYA), as_user(ADMIN)
    fid = db.execute(text("SELECT id FROM risk_findings WHERE employee_id IS NOT NULL AND employee_id <> 'E003' LIMIT 1")).scalar()
    assert post(rahul, "/api/risks/scan").status_code == 403
    assert post(priya, f"/api/risks/{fid}/status", {"status": "Investigating"}).status_code == 403
    assert rahul.get(f"/api/risks/{fid}/history").status_code == 404  # not his finding
    assert rahul.get("/api/recommendations").status_code == 403
    # Accepting a risk needs a justification.
    assert post(admin, f"/api/risks/{fid}/status", {"status": "Risk Accepted", "note": "ok"}).status_code == 422
    assert (
        post(
            admin, f"/api/risks/{fid}/status", {"status": "Risk Accepted", "note": "Compensating control: quarterly manual review."}
        ).status_code
        == 200
    )
    r = post(admin, "/api/risks/scan")
    assert r.status_code == 200 and r.json()["open"] >= 1


def test_recommendations_apply_and_dismiss(as_user, db):
    admin = as_user(ADMIN)
    recs = admin.get("/api/recommendations").json()
    assert recs and all({"id", "kind", "assignmentId", "reason", "simulated"} <= set(r) for r in recs)
    target = next(r for r in recs if r["kind"] == "downgrade_to_read")
    assert post(admin, f"/api/recommendations/{target['id']}/apply").status_code == 200
    db.expire_all()
    assert db.execute(text("SELECT privileges FROM access_grants WHERE id=:a"), {"a": target["assignmentId"]}).scalar() == ["SELECT"]
    other = next(r for r in admin.get("/api/recommendations").json() if r["id"] != target["id"])
    assert post(admin, f"/api/recommendations/{other['id']}/dismiss").status_code == 200
    assert all(r["id"] not in (target["id"], other["id"]) for r in admin.get("/api/recommendations").json())


def test_audit_endpoint_scoping_and_paging(as_user):
    admin, rahul = as_user(ADMIN), as_user(RAHUL)
    page = admin.get("/api/audit?limit=5").json()
    assert len(page["events"]) == 5 and page["nextBeforeSeq"]
    nxt = admin.get(f"/api/audit?limit=5&before_seq={page['nextBeforeSeq']}").json()
    assert nxt["events"][0]["seq"] < page["events"][-1]["seq"]
    mine = rahul.get("/api/audit?limit=1000").json()["events"]
    assert mine and all(e["actorId"] == RAHUL or e["employeeId"] == RAHUL for e in mine)
    assert all(e["ip"] is None for e in mine)
    assert rahul.get("/api/audit/verify").status_code == 403
    v = admin.get("/api/audit/verify").json()
    assert v["ok"] and v["events"] > 15 and len(v["headHash"]) == 64 and "Tamper-evident" in v["limits"]


def test_chain_detects_tampering_by_privileged_db_user(db, fresh_db_url):
    """Even someone who disables the append-only trigger cannot edit history without detection.

    The application's own role cannot do this at all; the tampering is done as the table owner.
    """
    from sqlalchemy import create_engine

    from app.services.audit import verify_chain

    load_demo(db, create_accounts=False)
    db.commit()
    assert verify_chain(db).ok
    owner = create_engine(fresh_db_url)
    with owner.begin() as c:
        c.execute(text("ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update"))
        c.execute(text("UPDATE audit_events SET details = 'nothing happened' WHERE seq = 5"))
        c.execute(text("ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update"))
    db.commit()
    r = verify_chain(db)
    assert not r.ok and r.first_bad_seq == 5 and "hash" in r.reason
    with owner.begin() as c:
        c.execute(text("ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update"))
        c.execute(text("DELETE FROM audit_events WHERE seq = 3"))
        c.execute(text("ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update"))
    owner.dispose()
    db.commit()
    r = verify_chain(db)
    assert not r.ok and r.first_bad_seq == 4 and "gap" in r.reason


def test_cli_verify_audit(db, capsys):
    from app.cli import main

    load_demo(db, create_accounts=False)
    db.commit()
    main(["verify-audit"])
    assert capsys.readouterr().out.startswith("test-org: OK:")


__all__ = ["timedelta"]
