"""add server risk rule types

Revision ID: 67952e735c06
Revises: 0c517f73a58b
Create Date: 2026-11-30 20:59:27.538116

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa  # noqa: F401

OLD_TYPES = (
    "dormant_account", "excessive_privilege", "unused_permission", "shared_credentials", "former_employee",
    "long_running_temporary", "conflicting_permissions", "sensitive_exposure", "unusual_access",
)
NEW_TYPES = (*OLD_TYPES, "privilege_escalation", "expired_access", "emergency_review_overdue")


def _q(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{v}'" for v in values)


# revision identifiers, used by Alembic.
revision: str = '67952e735c06'
down_revision: Union[str, Sequence[str], None] = '0c517f73a58b'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Allow the three server-only risk rule types (privilege escalation, expired access, overdue break-glass review)."""
    op.drop_constraint(op.f("ck_risk_findings_type_valid"), "risk_findings", type_="check")
    op.create_check_constraint("type_valid", "risk_findings", f"type IN ({_q(NEW_TYPES)})")


def downgrade() -> None:
    """Restore the original nine rule types. Fails safely if findings of the new types exist."""
    op.drop_constraint(op.f("ck_risk_findings_type_valid"), "risk_findings", type_="check")
    op.create_check_constraint("type_valid", "risk_findings", f"type IN ({_q(OLD_TYPES)})")
