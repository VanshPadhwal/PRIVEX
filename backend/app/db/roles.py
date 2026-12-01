"""Least-privileged runtime database role.

Migrations run as the database owner (``PRIVEX_MIGRATION_DATABASE_URL``). The API itself should
connect as a separate role (``PRIVEX_DATABASE_URL``) that:

- is not a superuser, cannot create roles or databases, and owns no tables (an owner can drop
  the audit trigger);
- may read and write governance tables;
- may only SELECT and INSERT on ``audit_events``: no UPDATE, DELETE or TRUNCATE, so even a
  compromised API process cannot rewrite the audit trail;
- is subject to Row-Level Security (NOBYPASSRLS, not the table owner), so every query is limited
  to the organisation in the transaction's tenant context.

``ensure_app_role`` is idempotent and is re-run after every migration so new tables are covered.
"""

from __future__ import annotations

import re

import psycopg
from psycopg import sql
from sqlalchemy.engine import make_url

ROLE_NAME = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")
APPEND_ONLY = ("audit_events",)
READ_ONLY = ("alembic_version",)


def _conninfo(url: str) -> str:
    return make_url(url).set(drivername="postgresql").render_as_string(hide_password=False)


def ensure_app_role(owner_url: str, runtime_url: str) -> list[str]:
    """Create or update the runtime role named in ``runtime_url`` and grant least privilege."""
    rt = make_url(runtime_url)
    owner = make_url(owner_url)
    role, password = rt.username or "", rt.password or ""
    if not ROLE_NAME.match(role):
        raise ValueError("The runtime database user must be a plain lower-case identifier.")
    if role == owner.username:
        raise ValueError("The runtime URL uses the migration (owner) account; configure a separate role.")
    if len(password) < 16:
        raise ValueError("The runtime database password must be at least 16 characters.")
    done: list[str] = []
    with psycopg.connect(_conninfo(owner_url), autocommit=True) as conn, conn.cursor() as cur:
        r = sql.Identifier(role)
        exists = cur.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (role,)).fetchone()
        if not exists:
            cur.execute(sql.SQL("CREATE ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS").format(r))
            done.append(f"created role {role}")
        cur.execute(
            sql.SQL("ALTER ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD {}").format(
                r, sql.Literal(password)
            )
        )
        db = cur.execute("SELECT current_database()").fetchone()[0]  # type: ignore[index]
        cur.execute(sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(sql.Identifier(db), r))
        cur.execute(sql.SQL("GRANT USAGE ON SCHEMA public TO {}").format(r))
        cur.execute(sql.SQL("REVOKE CREATE ON SCHEMA public FROM {}").format(r))
        tables = [t for (t,) in cur.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1").fetchall()]
        for t in tables:
            ident = sql.Identifier("public", t)
            cur.execute(sql.SQL("REVOKE ALL ON TABLE {} FROM {}").format(ident, r))
            if t in APPEND_ONLY:
                privs = "SELECT, INSERT"
            elif t in READ_ONLY:
                privs = "SELECT"
            else:
                privs = "SELECT, INSERT, UPDATE, DELETE"
            cur.execute(sql.SQL("GRANT " + privs + " ON TABLE {} TO {}").format(ident, r))
        cur.execute(sql.SQL("GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO {}").format(r))
        # Tenant-context helpers and the SECURITY DEFINER sign-in lookups (see the multi-tenancy migration).
        cur.execute(sql.SQL("GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO {}").format(r))
        done.append(f"granted least privilege on {len(tables)} tables ({', '.join(APPEND_ONLY)} append-only)")
    return done


def runtime_role_problems(db) -> list[str]:  # type: ignore[no-untyped-def]
    """Reasons the connected role is more privileged than the API needs (empty when hardened)."""
    from sqlalchemy import text

    row = db.execute(
        text(
            "SELECT r.rolsuper, r.rolcreaterole, r.rolbypassrls, "
            "EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user), "
            "has_table_privilege('public.audit_events', 'UPDATE') OR has_table_privilege('public.audit_events', 'DELETE') "
            "OR has_table_privilege('public.audit_events', 'TRUNCATE') "
            "FROM pg_roles r WHERE r.rolname = current_user"
        )
    ).one()
    problems = []
    if row[0]:
        problems.append("is a superuser")
    if row[1]:
        problems.append("can create roles")
    if row[2]:
        problems.append("bypasses Row-Level Security (tenant isolation)")
    if row[3]:
        problems.append("owns PRIVEX tables (could drop the audit trigger and bypasses tenant isolation)")
    if row[4]:
        problems.append("may UPDATE, DELETE or TRUNCATE audit_events")
    return problems
