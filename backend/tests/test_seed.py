"""Phase 4: demo seed import mirrors the frontend seed and the effective-permission engine port."""

from __future__ import annotations

import json

from sqlalchemy import func, select, text

from app.models import AccessGrant, AccessRequest, Employee, RiskFinding, UserAccount
from app.services.clock import utcnow
from app.services.graph import load_graph
from app.services.permissions import aggregate, compute_effective, privileges_on, role_holders
from app.services.seed import SEED_FILE, load_demo


def test_seed_loads_counts_and_accounts(db):
    creds = load_demo(db)
    src = json.loads(SEED_FILE.read_text(encoding="utf-8"))["state"]
    assert db.scalar(select(func.count()).select_from(Employee)) == len(src["employees"])
    assert db.scalar(select(func.count()).select_from(AccessGrant)) == len(src["assignments"])
    assert db.scalar(select(func.count()).select_from(AccessRequest)) == len(src["requests"])
    assert db.scalar(select(func.count()).select_from(RiskFinding)) == len(src["findings"])
    humans = [e for e in src["employees"] if e["accountType"] == "human" and e["status"] == "active"]
    assert len(creds) == len(humans) and db.scalar(select(func.count()).select_from(UserAccount)) == len(humans)
    # The demo administrator is the demo organisation's owner (and so a governance administrator).
    admins = db.scalars(select(UserAccount.employee_id).where(UserAccount.app_role.in_(("org_owner", "governance_admin")))).all()
    assert admins == ["E001"]
    assert db.scalar(select(UserAccount.app_role).where(UserAccount.employee_id == "E001")) == "org_owner"
    # Passwords are random per install and only hashes are stored.
    assert all(len(p) >= 20 for p in creds.values())
    assert db.scalar(text("SELECT count(*) FROM user_accounts WHERE password_hash LIKE '$argon2id$%'")) == len(humans)
    # Demo history is imported into a valid chain.
    from app.services.audit import verify_chain

    r = verify_chain(db)
    assert r.ok and r.events == len(src["audit"]) + 1


def test_seed_refuses_non_empty_database(db):
    load_demo(db, create_accounts=False)
    import pytest

    from app.services.seed import SeedError

    with pytest.raises(SeedError):
        load_demo(db, create_accounts=False)


def test_seed_timestamps_are_current(db):
    load_demo(db, create_accounts=False)
    a27 = db.get(AccessGrant, "A27")
    hours_left = (a27.expires_at - utcnow()).total_seconds() / 3600
    assert 19 < hours_left <= 20.5  # seeded as "expires in 20 hours"


def test_effective_permissions_match_frontend_semantics(db):
    load_demo(db, create_accounts=False)
    g = load_graph(db)
    now = utcnow()
    rahul = g.employees["E003"]  # Engineering Team + Platform On-Call; direct DELETE on customers
    eff = compute_effective(rahul, g, now)
    origins = {e.origin for e in eff}
    assert origins == {"direct", "group"}
    # Nested roles: Developer → core_banking_app_rw / qa_sandbox_full → core_banking_readonly
    labels = {e.via_label for e in eff}
    assert any("Developer" in lbl and "core_banking_readonly" in lbl for lbl in labels)
    # A23 is a group grant (G04) — Rahul is not in G04, so it must not appear.
    assert all(e.grant.id != "A23" for e in eff)
    privs = privileges_on(eff, "DB01", "public", "customers")
    assert {"SELECT", "INSERT", "UPDATE", "DELETE"} <= set(privs)
    agg = aggregate(eff)
    assert all(row.key.count("|") == 2 for row in agg)
    # DBA role holders include the DBA (ADMIN through R04).
    assert any(e.id == "E004" for e in role_holders(g, "R04"))


def test_expired_grants_are_not_effective(db):
    load_demo(db, create_accounts=False)
    g = load_graph(db)
    vikram = g.employees["E004"]
    eff = compute_effective(vikram, g, utcnow())
    assert all(e.grant.id != "A31" for e in eff)  # expired emergency grant
