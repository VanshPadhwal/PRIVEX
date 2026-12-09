"""Job history per organisation: job_runs gains org_id and Row-Level Security.

Fixes a cross-tenant information leak: GET /api/system/jobs showed every organisation's job runs.
Existing rows keep org_id NULL and are therefore visible to no tenant (operators can still read
them as the owner). Additive; downgrade drops the policy and column.

Revision ID: 804ffd51b569
Revises: 7663f3becad6
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "804ffd51b569"
down_revision: str | Sequence[str] | None = "7663f3becad6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("job_runs", sa.Column("org_id", sa.Integer(), nullable=True))
    op.create_foreign_key(op.f("fk_job_runs_org_id_organizations"), "job_runs", "organizations", ["org_id"], ["id"], ondelete="CASCADE")
    op.create_index(op.f("ix_job_runs_org_id"), "job_runs", ["org_id"], unique=False)
    op.execute("ALTER TABLE job_runs ENABLE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY tenant_isolation ON job_runs USING (org_id = privex_org()) WITH CHECK (org_id = privex_org())")


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS tenant_isolation ON job_runs")
    op.execute("ALTER TABLE job_runs DISABLE ROW LEVEL SECURITY")
    op.drop_index(op.f("ix_job_runs_org_id"), table_name="job_runs")
    op.drop_constraint(op.f("fk_job_runs_org_id_organizations"), "job_runs", type_="foreignkey")
    op.drop_column("job_runs", "org_id")
