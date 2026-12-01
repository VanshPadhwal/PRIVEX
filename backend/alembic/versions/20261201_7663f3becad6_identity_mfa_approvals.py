"""Identity (Phase 12): TOTP second factor and recovery codes, session MFA state, multi-approver
access requests and the revocation_failed risk type.

All changes are additive with defaults (no data rewritten). Downgrade drops the new columns and
table; it fails safely if revocation_failed findings exist.

Revision ID: 7663f3becad6
Revises: 934cb8f0b33b
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "7663f3becad6"
down_revision: str | Sequence[str] | None = "934cb8f0b33b"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_TYPES = (
    "dormant_account",
    "excessive_privilege",
    "unused_permission",
    "shared_credentials",
    "former_employee",
    "long_running_temporary",
    "conflicting_permissions",
    "sensitive_exposure",
    "unusual_access",
    "privilege_escalation",
    "expired_access",
    "emergency_review_overdue",
)
NEW_TYPES = (*OLD_TYPES, "revocation_failed")


def _q(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{v}'" for v in values)


def upgrade() -> None:
    op.add_column("user_accounts", sa.Column("mfa_secret_ciphertext", sa.LargeBinary(), nullable=True))
    op.add_column("user_accounts", sa.Column("mfa_enabled", sa.Boolean(), server_default="false", nullable=False))
    op.add_column("user_accounts", sa.Column("mfa_enabled_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("user_accounts", sa.Column("mfa_last_step", sa.BigInteger(), nullable=True))

    op.add_column("sessions", sa.Column("mfa_state", sa.String(length=16), server_default="ok", nullable=False))
    op.add_column("sessions", sa.Column("mfa_failures", sa.Integer(), server_default="0", nullable=False))
    op.create_check_constraint(op.f("ck_sessions_mfa_state_valid"), "sessions", "mfa_state IN ('ok', 'pending', 'enroll')")

    op.create_table(
        "mfa_recovery_codes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("code_hash", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("org_id", sa.Integer(), server_default=sa.text("privex_current_org()"), nullable=False),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"], name=op.f("fk_mfa_recovery_codes_org_id_organizations"), ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["user_id"], ["user_accounts.id"], name=op.f("fk_mfa_recovery_codes_user_id_user_accounts"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_mfa_recovery_codes")),
        sa.UniqueConstraint("code_hash", name=op.f("uq_mfa_recovery_codes_code_hash")),
    )
    op.create_index(op.f("ix_mfa_recovery_codes_org_id"), "mfa_recovery_codes", ["org_id"], unique=False)
    op.create_index(op.f("ix_mfa_recovery_codes_user_id"), "mfa_recovery_codes", ["user_id"], unique=False)
    op.execute("ALTER TABLE mfa_recovery_codes ENABLE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY tenant_isolation ON mfa_recovery_codes USING (org_id = privex_org()) WITH CHECK (org_id = privex_org())"
    )

    op.add_column("access_requests", sa.Column("approvals_required", sa.Integer(), server_default="1", nullable=False))

    op.drop_constraint(op.f("ck_risk_findings_type_valid"), "risk_findings", type_="check")
    op.create_check_constraint("type_valid", "risk_findings", f"type IN ({_q(NEW_TYPES)})")


def downgrade() -> None:
    op.drop_constraint(op.f("ck_risk_findings_type_valid"), "risk_findings", type_="check")
    op.create_check_constraint("type_valid", "risk_findings", f"type IN ({_q(OLD_TYPES)})")
    op.drop_column("access_requests", "approvals_required")
    op.drop_index(op.f("ix_mfa_recovery_codes_user_id"), table_name="mfa_recovery_codes")
    op.drop_index(op.f("ix_mfa_recovery_codes_org_id"), table_name="mfa_recovery_codes")
    op.drop_table("mfa_recovery_codes")
    op.drop_constraint(op.f("ck_sessions_mfa_state_valid"), "sessions", type_="check")
    op.drop_column("sessions", "mfa_failures")
    op.drop_column("sessions", "mfa_state")
    op.drop_column("user_accounts", "mfa_last_step")
    op.drop_column("user_accounts", "mfa_enabled_at")
    op.drop_column("user_accounts", "mfa_enabled")
    op.drop_column("user_accounts", "mfa_secret_ciphertext")
