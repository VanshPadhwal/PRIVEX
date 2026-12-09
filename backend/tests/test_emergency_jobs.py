"""Phase 6: break-glass and emergency requests, background jobs (idempotency, locking, failures)."""

from __future__ import annotations

import pytest
from sqlalchemy import create_engine, text

from tests.helpers import ADMIN, NEHA, PRIYA, RAHUL, VIKRAM, audit_actions, post, put

REASON = "Settlement batch stuck; clearing cut-off in 40 minutes, need to reset status."


@pytest.fixture(autouse=True)
def _reset_limits():
    from app.core.ratelimit import api_write_limiter, auth_limiter

    auth_limiter.reset()
    api_write_limiter.reset()


def _open(c, **kw):
    body = {
        "database_id": "DB01",
        "schema_name": "public",
        "privileges": ["SELECT", "UPDATE"],
        "reason": REASON,
        "incident_ref": "INC-5001",
        "duration_hours": 2,
    } | kw
    return post(c, "/api/emergency", body)


def test_on_call_responder_activates_immediately(as_user, db):
    rahul = as_user(RAHUL)  # member of Platform On-Call (G03)
    r = _open(rahul)
    assert r.status_code == 201 and r.json()["status"] == "Active" and r.json()["activationMode"] == "break_glass"
    eid = r.json()["id"]
    row = db.execute(
        text(
            "SELECT g.status, g.source, g.is_temporary, e.expires_at - e.activated_at FROM emergency_sessions e JOIN access_grants g ON g.id = e.grant_id WHERE e.id=:e"
        ),
        {"e": eid},
    ).one()
    assert row[0:3] == ("active", "emergency", True) and row[3].total_seconds() == 2 * 3600
    assert "EMERGENCY_ACTIVATED" in audit_actions(db)
    # Data owner (Vikram owns core-banking) and admins are notified.
    assert (
        db.execute(
            text(
                "SELECT count(*) FROM notifications WHERE title='Break-glass access activated' AND (recipient_id='E002' OR recipient_id IS NULL)"
            )
        ).scalar()
        == 2
    )
    assert _open(rahul).status_code == 409  # one open session per database


def test_non_eligible_person_needs_approval(as_user, db):
    neha, priya = as_user(NEHA), as_user(PRIYA)
    r = _open(neha, database_id="DB04", schema_name="ledger", privileges=["UPDATE"])
    assert r.status_code == 201 and r.json()["status"] == "Requested" and r.json()["expiresAt"] is None
    eid = r.json()["id"]
    assert db.execute(text("SELECT count(*) FROM access_grants WHERE emergency_id=:e"), {"e": eid}).scalar() == 0  # nothing granted yet
    assert post(neha, f"/api/emergency/{eid}/decision", {"approve": True}).status_code == 403  # not her own
    rahul = as_user(RAHUL)
    assert post(rahul, f"/api/emergency/{eid}/decision", {"approve": True}).status_code == 403  # not an owner
    r = post(priya, f"/api/emergency/{eid}/decision", {"approve": True, "comment": "Confirmed with controller."})
    assert r.status_code == 200 and r.json()["status"] == "Active" and r.json()["expiresAt"]
    assert post(priya, f"/api/emergency/{eid}/decision", {"approve": True}).status_code == 409


def test_scope_and_policy_restrictions(as_user):
    rahul, admin = as_user(RAHUL), as_user(ADMIN)
    assert _open(rahul, privileges=["ADMIN"]).status_code == 422
    assert _open(rahul, privileges=["DROP"]).status_code == 422
    assert _open(rahul, duration_hours=9).status_code == 422
    assert _open(rahul, incident_ref="urgent!").status_code == 422
    assert _open(rahul, reason="too short").status_code == 422
    assert _open(rahul, requester_id=NEHA).status_code == 403  # not for someone else
    assert _open(admin, requester_id=NEHA, database_id="DB05", schema_name="crm").status_code == 201  # admins may act for others


def test_revoke_and_review(as_user, db):
    rahul, vikram, admin = as_user(RAHUL), as_user(VIKRAM), as_user(ADMIN)
    eid = _open(rahul).json()["id"]
    assert (
        post(rahul, f"/api/emergency/{eid}/actions", {"text": "UPDATE public.accounts SET flag=false WHERE id=42 (1 row)"}).status_code
        == 200
    )
    assert (
        post(
            vikram, f"/api/emergency/{eid}/review", {"outcome": "Justified", "notes": "Fix verified against incident timeline."}
        ).status_code
        == 422
    )  # still active
    assert post(rahul, f"/api/emergency/{eid}/revoke").status_code == 200
    assert (
        db.execute(
            text("SELECT g.status FROM emergency_sessions e JOIN access_grants g ON g.id=e.grant_id WHERE e.id=:e"), {"e": eid}
        ).scalar()
        == "revoked"
    )
    assert post(rahul, f"/api/emergency/{eid}/actions", {"text": "late"}).status_code == 409
    assert (
        post(rahul, f"/api/emergency/{eid}/review", {"outcome": "Justified", "notes": "I approve of myself entirely."}).status_code == 403
    )
    assert (
        post(
            vikram, f"/api/emergency/{eid}/review", {"outcome": "Needs follow-up", "notes": "Root cause ticket required for the batch job."}
        ).status_code
        == 200
    )
    assert (
        post(admin, f"/api/emergency/{eid}/review", {"outcome": "Justified", "notes": "Second opinion should be refused."}).status_code
        == 409
    )
    acts = audit_actions(db)
    assert {"EMERGENCY_ACTION_LOGGED", "EMERGENCY_REVOKED", "EMERGENCY_REVIEWED"} <= set(acts)


def test_emergency_expires_automatically_via_job(as_user, db):
    from app.jobs.scheduler import run_jobs_once

    rahul, admin = as_user(RAHUL), as_user(ADMIN)
    eid = _open(rahul).json()["id"]
    db.execute(
        text("INSERT INTO system_settings (key, value, updated_by) VALUES ('demo_clock_offset_ms', '{\"ms\": 10800000}', 'E001')")
    )  # +3h, bypassing hooks
    db.commit()
    res = run_jobs_once()
    assert res["grant_expiry"] >= 1
    db.expire_all()
    assert db.execute(text("SELECT status FROM emergency_sessions WHERE id=:e"), {"e": eid}).scalar() == "Expired"
    assert "EMERGENCY_EXPIRED" in audit_actions(db)
    review_notes = db.execute(text("SELECT count(*) FROM notifications WHERE dedupe_key = :k"), {"k": f"review-required:{eid}"}).scalar()
    run_jobs_once()  # retry: nothing changes, no duplicate notifications
    assert (
        db.execute(text("SELECT count(*) FROM notifications WHERE dedupe_key = :k"), {"k": f"review-required:{eid}"}).scalar()
        == review_notes
    )
    assert admin.get("/api/system/jobs").status_code == 200 and rahul.get("/api/system/jobs").status_code == 403


def test_eligible_groups_policy_is_admin_only_and_audited(as_user, db):
    admin, rahul = as_user(ADMIN), as_user(RAHUL)
    assert put(rahul, "/api/emergency/policy/groups", {"groups": ["G01"]}).status_code == 403
    assert put(admin, "/api/emergency/policy/groups", {"groups": ["NOPE"]}).status_code == 422
    assert put(admin, "/api/emergency/policy/groups", {"groups": ["G02"]}).status_code == 200
    assert "SECURITY_SETTING_CHANGED" in audit_actions(db)
    # Rahul (G03 only) is no longer eligible: his next emergency needs approval.
    assert _open(rahul).json()["status"] == "Requested"


def test_jobs_idempotent_and_recorded(db):
    from app.jobs.scheduler import run_jobs_once
    from app.services.seed import load_demo

    load_demo(db, create_accounts=False)
    first = run_jobs_once()
    second = run_jobs_once()
    assert set(first) == {
        "grant_expiry",
        "emergency_expiry",
        "destination_backfill",
        "expiry_revocation",
        "request_sla",
        "review_deadlines",
        "risk_reassessment",
        "housekeeping",
    }
    assert all(v == 0 for v in second.values()), second
    assert db.execute(text("SELECT count(*) FROM job_runs WHERE ok")).scalar() == 16  # 8 jobs x 2 runs


def test_only_one_runner_holds_the_job_lock(fresh_db_url, db):
    from app.jobs.scheduler import JOB_LOCK_KEY, run_jobs_once

    other = create_engine(fresh_db_url)
    with other.connect() as c:
        assert c.execute(text("SELECT pg_try_advisory_lock(:k)"), {"k": JOB_LOCK_KEY}).scalar()
        assert "skipped" in run_jobs_once()
        c.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": JOB_LOCK_KEY})
    other.dispose()
    assert "skipped" not in run_jobs_once()


def test_failing_job_does_not_block_others(db):
    from app.jobs.scheduler import run_jobs_once

    def boom(_db):  # type: ignore[no-untyped-def]
        raise RuntimeError("simulated failure")

    res = run_jobs_once({"broken": boom, "ok": lambda _db: 0})
    # Jobs run per organisation; the error names the organisation it failed for.
    assert res["broken"] == f"error: org {db.info['privex_org_id']}: RuntimeError" and res["ok"] == 0
    assert db.execute(text("SELECT count(*) FROM job_runs WHERE job='broken' AND ok IS false")).scalar() == 1


def test_housekeeping_prunes_auth_rows_but_never_audit(db):
    from app.jobs.registry import _housekeeping

    db.execute(
        text("INSERT INTO login_attempts (email, success, at) VALUES ('old@x', false, now() - interval '40 days'), ('new@x', false, now())")
    )
    db.commit()
    before_audit = db.execute(text("SELECT count(*) FROM audit_events")).scalar()
    assert _housekeeping(db) == 1
    db.commit()
    assert db.execute(text("SELECT count(*) FROM login_attempts")).scalar() == 1
    assert db.execute(text("SELECT count(*) FROM audit_events")).scalar() == before_audit


def test_scheduler_loop_runs_and_stops(fresh_db_url):
    import asyncio

    from app.jobs.registry import JOBS
    from app.jobs.scheduler import Scheduler

    # Job runs are recorded per organisation (audit fix S3), so the loop needs one to run for.
    eng = create_engine(fresh_db_url)
    with eng.begin() as c:
        org = c.execute(text("INSERT INTO organizations (name, slug) VALUES ('Loop Org', 'loop-org') RETURNING id")).scalar()

    async def go() -> None:
        s = Scheduler(interval_seconds=5)
        s.start()
        await asyncio.sleep(1.5)
        await s.stop()

    asyncio.run(go())
    with eng.connect() as c:
        jobs = {j for (j,) in c.execute(text("SELECT DISTINCT job FROM job_runs WHERE org_id = :o"), {"o": org}).all()}
    eng.dispose()
    assert jobs == set(JOBS)  # every registered job ran (and was recorded) for the organisation


def test_full_8_hour_session_satisfies_database_constraint(as_user, db):
    """Regression: activation and expiry must share one timestamp or 8h sessions break the CHECK."""
    rahul = as_user(RAHUL)
    r = _open(rahul, duration_hours=8)
    assert r.status_code == 201, r.text
    span = db.execute(text("SELECT expires_at - activated_at FROM emergency_sessions WHERE id=:e"), {"e": r.json()["id"]}).scalar()
    assert span.total_seconds() == 8 * 3600
