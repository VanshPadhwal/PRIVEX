"""Multi-tenancy: organisations, tenant column + Row-Level Security on every tenant table,
per-organisation audit chains, custom roles and extended application roles.

Existing single-tenant data (if any) is assigned to organisation 1. The append-only audit rows are
not rewritten: new columns are added with constant defaults (a catalogue-only change in
PostgreSQL 11+, no UPDATE and therefore no audit trigger involved).

Downgrade is supported only while a single organisation exists, and audit events written after
the upgrade (hash version 2) will not verify under the pre-tenancy code. It is meant for
development rollback; production rollback is restore-from-backup (docs/BACKUP_RECOVERY.md).

Revision ID: 934cb8f0b33b
Revises: 0550cf266c70
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "934cb8f0b33b"
down_revision: str | Sequence[str] | None = "0550cf266c70"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Every table holding organisation data. Platform tables (organizations, login_attempts, job_runs,
# alembic_version) are deliberately absent.
TENANT_TABLES = (
    "access_grants",
    "grant_extensions",
    "access_requests",
    "approval_records",
    "departments",
    "department_baseline_groups",
    "employees",
    "employee_activity",
    "groups",
    "group_members",
    "governance_roles",
    "role_parents",
    "group_roles",
    "employee_roles",
    "risk_findings",
    "risk_finding_grants",
    "risk_finding_notes",
    "risk_finding_history",
    "risk_remediations",
    "review_campaigns",
    "review_items",
    "emergency_sessions",
    "emergency_actions",
    "notifications",
    "dismissed_recommendations",
    "user_accounts",
    "sessions",
    "auth_tokens",
    "databases",
    "database_owners",
    "db_schemas",
    "db_tables",
    "db_columns",
    "activity_daily",
    "audit_events",
    "db_connections",
    "connector_operations",
)
RLS_TABLES = (*TENANT_TABLES, "system_settings", "org_roles")

# (table, old constraint, new constraint, new columns)
UNIQUE_SWAPS = (
    ("departments", "uq_departments_name", "uq_departments_org_name", ["org_id", "name"]),
    ("departments", "uq_departments_code", "uq_departments_org_code", ["org_id", "code"]),
    ("employees", "uq_employees_email", "uq_employees_org_email", ["org_id", "email"]),
    ("groups", "uq_groups_name", "uq_groups_org_name", ["org_id", "name"]),
    ("governance_roles", "uq_governance_roles_name", "uq_governance_roles_org_name", ["org_id", "name"]),
    ("databases", "uq_databases_name", "uq_databases_org_name", ["org_id", "name"]),
    ("risk_findings", "uq_risk_findings_key", "uq_risk_findings_org_key", ["org_id", "key"]),
    (
        "dismissed_recommendations",
        "uq_dismissed_recommendations_key",
        "uq_dismissed_recommendations_org_key",
        ["org_id", "recommendation_key"],
    ),
    ("audit_events", "uq_audit_events_id", "uq_audit_events_org_event_id", ["org_id", "id"]),
)

PERMISSIONS = (
    "org.manage",
    "members.manage",
    "governance.admin",
    "org.read_all",
    "connectors.manage",
    "connectors.execute",
    "risk.manage",
    "reviews.manage",
    "audit.read",
)
OLD_ROLES = ("governance_admin", "employee")
NEW_ROLES = ("org_owner", "governance_admin", "db_admin", "security_officer", "auditor", "employee")

LOOKUP_FUNCTIONS = (
    # Pre-authentication lookups. SECURITY DEFINER: they run as the table owner and so see every
    # tenant, but each returns only the identifiers needed to establish the tenant context.
    (
        "privex_auth_account(p_email text)",
        "TABLE(user_id integer, org_id integer)",
        "SELECT id, org_id FROM public.user_accounts WHERE email = p_email",
    ),
    (
        "privex_auth_session(p_token_hash text)",
        "TABLE(session_id integer, org_id integer)",
        "SELECT id, org_id FROM public.sessions WHERE token_hash = p_token_hash",
    ),
    (
        "privex_auth_token(p_token_hash text)",
        "TABLE(token_id integer, org_id integer)",
        "SELECT id, org_id FROM public.auth_tokens WHERE token_hash = p_token_hash",
    ),
)


def _in(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{v}'" for v in values)


def upgrade() -> None:
    conn = op.get_bind()

    # ---- tenant context helpers -------------------------------------------------------------
    op.execute(
        """
        CREATE FUNCTION privex_org() RETURNS integer LANGUAGE sql STABLE AS
        $$ SELECT NULLIF(current_setting('privex.org_id', true), '')::integer $$;
        """
    )
    op.execute(
        """
        CREATE FUNCTION privex_current_org() RETURNS integer LANGUAGE plpgsql STABLE AS $$
        DECLARE v integer := privex_org();
        BEGIN
          IF v IS NULL THEN
            RAISE EXCEPTION 'no tenant context: privex.org_id is not set' USING ERRCODE = 'insufficient_privilege';
          END IF;
          RETURN v;
        END $$;
        """
    )

    # ---- organisations ------------------------------------------------------------------------
    op.create_table(
        "organizations",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("slug", sa.String(length=48), nullable=False),
        sa.Column("status", sa.String(length=20), server_default="active", nullable=False),
        sa.Column("plan", sa.String(length=20), server_default="starter", nullable=False),
        sa.Column("max_users", sa.Integer(), nullable=True),
        sa.Column("max_connections", sa.Integer(), nullable=True),
        sa.Column("audit_retention_days", sa.Integer(), server_default="365", nullable=False),
        sa.Column("settings", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'{}'::jsonb"), nullable=False),
        sa.Column("status_reason", sa.Text(), nullable=True),
        sa.Column("deletion_requested_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("retention_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_demo", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("audit_retention_days >= 30", name=op.f("ck_organizations_retention_min")),
        sa.CheckConstraint("max_connections IS NULL OR max_connections >= 0", name=op.f("ck_organizations_max_connections_nonneg")),
        sa.CheckConstraint("max_users IS NULL OR max_users > 0", name=op.f("ck_organizations_max_users_positive")),
        sa.CheckConstraint("plan IN ('starter', 'professional', 'business', 'enterprise')", name=op.f("ck_organizations_plan_valid")),
        sa.CheckConstraint("slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'", name=op.f("ck_organizations_slug_format")),
        sa.CheckConstraint("status IN ('active', 'suspended', 'pending_deletion')", name=op.f("ck_organizations_status_valid")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_organizations")),
        sa.UniqueConstraint("slug", name=op.f("uq_organizations_slug")),
    )

    has_data = conn.execute(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM employees) OR EXISTS (SELECT 1 FROM audit_events) "
            "OR EXISTS (SELECT 1 FROM user_accounts) OR EXISTS (SELECT 1 FROM system_settings) OR EXISTS (SELECT 1 FROM databases)"
        )
    ).scalar()
    if has_data:
        demo = conn.execute(sa.text("SELECT EXISTS (SELECT 1 FROM employees WHERE is_demo)")).scalar()
        conn.execute(
            # Existing installations keep working without limits: the backfilled organisation is unrestricted.
            sa.text("INSERT INTO organizations (id, name, slug, is_demo, plan) VALUES (1, :n, :s, :d, 'enterprise')"),
            {
                "n": "Veridian Finserv (demo)" if demo else "Default organisation",
                "s": "veridian-demo" if demo else "default",
                "d": bool(demo),
            },
        )
        op.execute("SELECT setval(pg_get_serial_sequence('organizations', 'id'), 1)")

    # ---- tenant column on every tenant table ----------------------------------------------------
    # With existing data the column is backfilled through a constant default (catalogue-only),
    # then the default switches to the transaction's tenant context.
    for t in (*TENANT_TABLES, "system_settings"):
        # (An empty table needs no default here; a function default would be evaluated at ALTER time.)
        op.execute(f"ALTER TABLE {t} ADD COLUMN org_id integer NOT NULL" + (" DEFAULT 1" if has_data else ""))
        op.execute(f"ALTER TABLE {t} ALTER COLUMN org_id SET DEFAULT privex_current_org()")
        op.create_foreign_key(op.f(f"fk_{t}_org_id_organizations"), t, "organizations", ["org_id"], ["id"], ondelete="RESTRICT")
        if t != "system_settings":
            op.create_index(op.f(f"ix_{t}_org_id"), t, ["org_id"], unique=False)

    op.drop_constraint(op.f("pk_system_settings"), "system_settings", type_="primary")
    op.create_primary_key(op.f("pk_system_settings"), "system_settings", ["org_id", "key"])

    for table, old, new, cols in UNIQUE_SWAPS:
        op.drop_constraint(old, table, type_="unique")
        op.create_unique_constraint(new, table, cols)

    # ---- per-organisation audit chains -----------------------------------------------------------
    op.add_column("audit_events", sa.Column("org_seq", sa.BigInteger(), nullable=True))
    op.execute("ALTER TABLE audit_events ADD COLUMN hash_version smallint NOT NULL DEFAULT 1")
    op.execute("ALTER TABLE audit_events ALTER COLUMN hash_version SET DEFAULT 2")
    op.create_unique_constraint("uq_audit_events_org_seq", "audit_events", ["org_id", "org_seq"])
    op.execute("CREATE SEQUENCE IF NOT EXISTS seq_audit_event START 1")
    op.execute("CREATE SEQUENCE IF NOT EXISTS seq_department START 1")
    op.execute("CREATE SEQUENCE IF NOT EXISTS seq_database START 1")
    op.execute("SELECT setval('seq_audit_event', COALESCE((SELECT max(seq) FROM audit_events), 0) + 1, false)")

    # ---- custom roles and extended application roles ---------------------------------------------
    op.create_table(
        "org_roles",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("description", sa.Text(), server_default="", nullable=False),
        sa.Column("permissions", postgresql.ARRAY(sa.Text()), server_default=sa.text("'{}'::text[]"), nullable=False),
        sa.Column("created_by", sa.String(length=32), nullable=False),
        sa.Column("org_id", sa.Integer(), server_default=sa.text("privex_current_org()"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            f"permissions <@ ARRAY[{_in(PERMISSIONS)}]::text[] AND NOT ('org.manage' = ANY(permissions))",
            name=op.f("ck_org_roles_permissions_valid"),
        ),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"], name=op.f("fk_org_roles_org_id_organizations"), ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_org_roles")),
        sa.UniqueConstraint("org_id", "name", name="uq_org_roles_org_name"),
    )
    op.create_index(op.f("ix_org_roles_org_id"), "org_roles", ["org_id"], unique=False)
    op.add_column("user_accounts", sa.Column("custom_role_id", sa.Integer(), nullable=True))
    op.create_foreign_key(
        op.f("fk_user_accounts_custom_role_id_org_roles"), "user_accounts", "org_roles", ["custom_role_id"], ["id"], ondelete="SET NULL"
    )
    op.drop_constraint(op.f("ck_user_accounts_app_role_valid"), "user_accounts", type_="check")
    op.create_check_constraint(op.f("ck_user_accounts_app_role_valid"), "user_accounts", f"app_role IN ({_in(NEW_ROLES)})")
    # The first administrator of a pre-existing organisation becomes its owner.
    op.execute(
        "UPDATE user_accounts SET app_role = 'org_owner' WHERE id = "
        "(SELECT id FROM user_accounts WHERE app_role = 'governance_admin' AND is_active ORDER BY id LIMIT 1)"
    )

    # ---- Row-Level Security ------------------------------------------------------------------------
    # The runtime role is not the table owner and has NOBYPASSRLS, so these policies apply to every
    # query the API makes. Missing context → privex_org() is NULL → no rows visible, inserts refused.
    for t in RLS_TABLES:
        op.execute(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY")
        op.execute(f"CREATE POLICY tenant_isolation ON {t} USING (org_id = privex_org()) WITH CHECK (org_id = privex_org())")

    for signature, returns, body in LOOKUP_FUNCTIONS:
        op.execute(
            f"CREATE FUNCTION {signature} RETURNS {returns} LANGUAGE sql STABLE SECURITY DEFINER "
            f"SET search_path = pg_catalog, public AS $$ {body} $$"
        )
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")


def downgrade() -> None:
    conn = op.get_bind()
    n = conn.execute(sa.text("SELECT count(*) FROM organizations")).scalar() or 0
    if n > 1:
        raise RuntimeError("Cannot downgrade: more than one organisation exists. Restore a pre-upgrade backup instead.")

    for signature, _returns, _body in LOOKUP_FUNCTIONS:
        op.execute(f"DROP FUNCTION IF EXISTS {signature}")
    for t in RLS_TABLES:
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {t}")
        op.execute(f"ALTER TABLE {t} DISABLE ROW LEVEL SECURITY")

    op.execute("UPDATE user_accounts SET app_role = 'governance_admin' WHERE app_role <> 'employee'")
    op.drop_constraint(op.f("ck_user_accounts_app_role_valid"), "user_accounts", type_="check")
    op.create_check_constraint(op.f("ck_user_accounts_app_role_valid"), "user_accounts", f"app_role IN ({_in(OLD_ROLES)})")
    op.drop_constraint(op.f("fk_user_accounts_custom_role_id_org_roles"), "user_accounts", type_="foreignkey")
    op.drop_column("user_accounts", "custom_role_id")
    op.drop_index(op.f("ix_org_roles_org_id"), table_name="org_roles")
    op.drop_table("org_roles")

    op.drop_constraint("uq_audit_events_org_seq", "audit_events", type_="unique")
    op.drop_column("audit_events", "hash_version")
    op.drop_column("audit_events", "org_seq")
    op.execute("DROP SEQUENCE IF EXISTS seq_audit_event")
    op.execute("DROP SEQUENCE IF EXISTS seq_department")
    op.execute("DROP SEQUENCE IF EXISTS seq_database")

    for table, old, new, cols in reversed(UNIQUE_SWAPS):
        op.drop_constraint(new, table, type_="unique")
        op.create_unique_constraint(old, table, [c for c in cols if c != "org_id"])

    op.drop_constraint(op.f("pk_system_settings"), "system_settings", type_="primary")
    op.create_primary_key(op.f("pk_system_settings"), "system_settings", ["key"])

    for t in (*TENANT_TABLES, "system_settings"):
        if t != "system_settings":
            op.drop_index(op.f(f"ix_{t}_org_id"), table_name=t)
        op.drop_constraint(op.f(f"fk_{t}_org_id_organizations"), t, type_="foreignkey")
        op.drop_column(t, "org_id")

    op.drop_table("organizations")
    op.execute("DROP FUNCTION IF EXISTS privex_current_org()")
    op.execute("DROP FUNCTION IF EXISTS privex_org()")
