"""Strict connector destination approval: organisation-scoped approvals of engine + host/IP/CIDR +
port. Every connector connection must match an approved destination of its own organisation.

Additive: one new row-level secured table. Existing connections are NOT approved by this
migration: they fail closed until an organisation owner approves their destination (the
destination_backfill job creates pending requests for them). Rollback drops the table, after which
connections also fail closed (no approvals).

Revision ID: ca230d2edb13
Revises: 804ffd51b569
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "ca230d2edb13"
down_revision: str | Sequence[str] | None = "804ffd51b569"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "connector_destinations",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("engine", sa.String(length=16), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("value", sa.String(length=255), nullable=False),
        sa.Column("port", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=16), server_default="pending", nullable=False),
        sa.Column("justification", sa.Text(), nullable=False),
        sa.Column("requested_by", sa.String(length=32), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("decided_by", sa.String(length=32), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_comment", sa.Text(), nullable=True),
        sa.Column("revoked_by", sa.String(length=32), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("org_id", sa.Integer(), server_default=sa.text("privex_current_org()"), nullable=False),
        sa.CheckConstraint("kind IN ('hostname', 'ip', 'cidr')", name=op.f("ck_connector_destinations_kind_valid")),
        sa.CheckConstraint("status IN ('pending', 'approved', 'rejected', 'revoked')", name=op.f("ck_connector_destinations_status_valid")),
        sa.CheckConstraint(
            "engine IN ('PostgreSQL', 'MySQL', 'SQL Server', 'Oracle', 'MongoDB')", name=op.f("ck_connector_destinations_engine_valid")
        ),
        sa.CheckConstraint("port BETWEEN 1 AND 65535", name=op.f("ck_connector_destinations_port_range")),
        sa.CheckConstraint("decided_by IS NULL OR decided_by <> requested_by", name=op.f("ck_connector_destinations_no_self_approval")),
        sa.CheckConstraint(
            "status IN ('pending', 'revoked') OR decided_by IS NOT NULL", name=op.f("ck_connector_destinations_decision_recorded")
        ),
        sa.CheckConstraint("status <> 'revoked' OR revoked_by IS NOT NULL", name=op.f("ck_connector_destinations_revocation_recorded")),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_connector_destinations_org_id_organizations"), ondelete="RESTRICT"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_connector_destinations")),
    )
    op.create_index(op.f("ix_connector_destinations_org_id"), "connector_destinations", ["org_id"], unique=False)
    op.create_index(
        "uq_connector_destinations_active",
        "connector_destinations",
        ["org_id", "engine", "kind", "value", "port"],
        unique=True,
        postgresql_where=sa.text("status IN ('pending', 'approved')"),
    )
    op.execute("ALTER TABLE connector_destinations ENABLE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY tenant_isolation ON connector_destinations USING (org_id = privex_org()) WITH CHECK (org_id = privex_org())")


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS tenant_isolation ON connector_destinations")
    op.drop_index("uq_connector_destinations_active", table_name="connector_destinations")
    op.drop_index(op.f("ix_connector_destinations_org_id"), table_name="connector_destinations")
    op.drop_table("connector_destinations")
