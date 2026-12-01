"""Phase 3: server-side authorisation rules (port of authz.ts)."""

from __future__ import annotations

import pytest

from app.core.errors import Forbidden, PolicyViolation
from app.services.authz import (
    Principal,
    can_decide_on_database,
    can_revoke_grant,
    decision_block_reason,
    normalise_privileges,
    require_admin,
    validate_request_policy,
)
from tests.helpers import make_person

ADMIN = Principal(1, "E1", "Admin", "governance_admin")
OWNER = Principal(2, "E2", "Owner", "employee", frozenset({"DB1"}))
EMP = Principal(3, "E3", "Emp", "employee")


def _db_with_owner(db):
    from app.models import DatabaseAsset, DatabaseOwner

    for e in ("E1", "E2", "E3"):
        make_person(db, e)
    db.add(
        DatabaseAsset(id="DB1", name="core", engine="PostgreSQL", environment="Production", criticality="High", sensitivity="Restricted")
    )
    db.add(DatabaseAsset(id="DB2", name="other", engine="MySQL", environment="Development", criticality="Low", sensitivity="Internal"))
    db.flush()
    db.add(DatabaseOwner(database_id="DB1", employee_id="E2", is_primary=True))
    db.commit()


def test_roles_reported():
    assert ADMIN.roles == ["governance_admin"]
    assert OWNER.roles == ["employee", "database_owner"]
    assert EMP.roles == ["employee"]


def test_decision_rights(db):
    _db_with_owner(db)
    assert can_decide_on_database(ADMIN, "DB2") and can_decide_on_database(OWNER, "DB1")
    assert not can_decide_on_database(OWNER, "DB2") and not can_decide_on_database(EMP, "DB1")
    assert decision_block_reason(db, OWNER, "E3", "DB1") is None
    assert "own request" in decision_block_reason(db, OWNER, "E2", "DB1")  # never self
    assert "own request" in decision_block_reason(db, ADMIN, "E1", "DB2")  # not even admins
    msg = decision_block_reason(db, EMP, "E2", "DB1")
    assert msg and "Person E2" in msg and "core" in msg


def test_revoke_rights():
    assert can_revoke_grant(EMP, "E3", "DB2")  # relinquish own access
    assert can_revoke_grant(OWNER, "E3", "DB1")
    assert not can_revoke_grant(EMP, "E2", "DB1")
    assert can_revoke_grant(ADMIN, "E3", "DB2")


def test_admin_guard():
    require_admin(ADMIN)
    with pytest.raises(Forbidden):
        require_admin(OWNER)


def test_privilege_and_policy_validation():
    assert normalise_privileges(["UPDATE", "SELECT", "SELECT"]) == ["SELECT", "UPDATE"]
    with pytest.raises(PolicyViolation):
        normalise_privileges(["SUPERUSER"])
    with pytest.raises(PolicyViolation):
        normalise_privileges([])
    with pytest.raises(PolicyViolation, match="72 hours"):
        validate_request_policy(["DROP"], None, "x" * 30)
    with pytest.raises(PolicyViolation, match="72 hours"):
        validate_request_policy(["ADMIN"], 100, "x" * 30)
    validate_request_policy(["ADMIN"], 72, "x" * 30)
    with pytest.raises(PolicyViolation, match="20 characters"):
        validate_request_policy(["SELECT"], 24, "too short")
