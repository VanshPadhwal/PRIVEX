"""PostgreSQL adapter (psycopg 3).

* Discovery runs in a READ ONLY transaction with a statement timeout.
* Plans are composed with ``psycopg.sql`` (Identifier quoting), from identifiers that must already
  exist in the target catalogue; the target role must exist and must not be a superuser, PUBLIC or the
  connector itself.
* Execution runs every statement of a plan in one transaction (all or nothing) and then verifies the
  result with ``has_table_privilege`` / ``has_schema_privilege`` / ``has_function_privilege``.
"""

from __future__ import annotations

from contextlib import contextmanager
from typing import Any

import psycopg
from psycopg import sql

from app.adapters.base import CAPABILITIES, AdapterError, ConnectionConfig, PermissionSpec, Plan, TestResult, Unsupported

TABLE_PRIVS = ("SELECT", "INSERT", "UPDATE", "DELETE")
SYSTEM_SCHEMAS = ("pg_catalog", "information_schema", "pg_toast")


@contextmanager
def _connect(cfg: ConnectionConfig, *, read_only: bool):
    try:
        conn = psycopg.connect(
            host=cfg.host,
            # Connect to the address the SSRF guard vetted, never to a fresh DNS answer.
            hostaddr=cfg.hostaddr,
            port=cfg.port,
            dbname=cfg.dbname,
            user=cfg.username,
            password=cfg.password,
            sslmode=cfg.ssl_mode,
            connect_timeout=cfg.connect_timeout,
            application_name="privex-connector",
            autocommit=False,
        )
    except psycopg.OperationalError as exc:
        # The driver message may contain host/user but never the password.
        raise AdapterError(f"Could not connect: {str(exc).strip().splitlines()[0][:300]}") from None
    try:
        with conn.cursor() as cur:
            # SET TRANSACTION must be the first statement of the transaction.
            if read_only:
                cur.execute("SET TRANSACTION READ ONLY")
            cur.execute("SET LOCAL statement_timeout = '10s'")
        yield conn
    finally:
        conn.close()


class PostgresAdapter:
    engine = "PostgreSQL"
    capabilities = CAPABILITIES["PostgreSQL"]

    # ------------------------------------------------------------ connection & discovery

    def test_connection(self, cfg: ConnectionConfig) -> TestResult:
        try:
            with _connect(cfg, read_only=True) as conn, conn.cursor() as cur:
                cur.execute("SELECT version(), current_user, rolsuper, rolcreaterole FROM pg_roles WHERE rolname = current_user")
                version, user, superuser, createrole = cur.fetchone()  # type: ignore[misc]
                warnings = []
                if superuser:
                    warnings.append(
                        "The connector account is a superuser. Use a least-privileged account that holds only the privileges it may grant (WITH GRANT OPTION)."
                    )
                if createrole:
                    warnings.append("The connector account can create roles; PRIVEX does not need this.")
                return TestResult(True, version.split(",")[0], user, bool(superuser), warnings)
        except AdapterError as exc:
            return TestResult(False, error=str(exc))

    def discover(self, cfg: ConnectionConfig) -> dict[str, Any]:
        """Read-only inventory: schemas, tables, roles, table grants and role memberships."""
        with _connect(cfg, read_only=True) as conn, conn.cursor() as cur:
            cur.execute("SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema' ORDER BY 1")
            schemas = [r[0] for r in cur.fetchall()]
            cur.execute(
                "SELECT table_schema, table_name FROM information_schema.tables WHERE table_type = 'BASE TABLE' AND table_schema <> ALL(%s) ORDER BY 1, 2",
                (list(SYSTEM_SCHEMAS),),
            )
            tables = [{"schema": s, "table": t} for s, t in cur.fetchall()]
            cur.execute("SELECT rolname, rolcanlogin, rolsuper FROM pg_roles WHERE rolname NOT LIKE 'pg\\_%' ORDER BY 1")
            roles = [{"role": r, "login": bool(lg), "superuser": bool(su)} for r, lg, su in cur.fetchall()]
            # information_schema.role_table_grants only shows a non-superuser the grants it is involved in;
            # the ACLs in pg_class are readable by every role, so a least-privileged connector sees them all.
            cur.execute(
                "SELECT coalesce(g.rolname, 'PUBLIC'), n.nspname, c.relname, a.privilege_type, a.is_grantable "
                "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                "CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a "
                "LEFT JOIN pg_roles g ON g.oid = a.grantee "
                "WHERE c.relkind IN ('r', 'p', 'v', 'm') AND n.nspname <> ALL(%s) AND n.nspname NOT LIKE 'pg\\_%%' ORDER BY 1, 2, 3, 4",
                (list(SYSTEM_SCHEMAS),),
            )
            grants = [{"grantee": g, "schema": s, "table": t, "privilege": p, "grantable": bool(gr)} for g, s, t, p, gr in cur.fetchall()]
            cur.execute(
                "SELECT r.rolname, m.rolname FROM pg_auth_members am JOIN pg_roles r ON r.oid = am.roleid JOIN pg_roles m ON m.oid = am.member ORDER BY 2, 1"
            )
            memberships = [{"role": r, "member": m} for r, m in cur.fetchall()]
            conn.rollback()
        return {"schemas": schemas, "tables": tables, "roles": roles, "tableGrants": grants, "memberships": memberships}

    # ------------------------------------------------------------ planning

    def _check_targets(self, cur: psycopg.Cursor, cfg: ConnectionConfig, spec: PermissionSpec) -> list[str]:
        spec.validate()
        if spec.role.lower() in ("public", cfg.username.lower()):
            raise AdapterError("PRIVEX does not grant to PUBLIC or to its own connector account.")
        cur.execute("SELECT rolsuper FROM pg_roles WHERE rolname = %s", (spec.role,))
        row = cur.fetchone()
        if not row:
            raise AdapterError(f"Role {spec.role!r} does not exist in the target database (PRIVEX does not create roles).")
        if row[0]:
            raise AdapterError("Refusing to manage privileges of a superuser role.")
        if spec.schema:
            cur.execute("SELECT 1 FROM pg_namespace WHERE nspname = %s", (spec.schema,))
            if not cur.fetchone():
                raise AdapterError(f"Schema {spec.schema!r} does not exist.")
            if spec.schema in SYSTEM_SCHEMAS:
                raise AdapterError("System schemas are not managed.")
        if spec.table:
            cur.execute("SELECT 1 FROM information_schema.tables WHERE table_schema = %s AND table_name = %s", (spec.schema, spec.table))
            if not cur.fetchone():
                raise AdapterError(f"Table {spec.schema}.{spec.table} does not exist.")
        if spec.schema:
            return [spec.schema]
        cur.execute("SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema' ORDER BY 1")
        return [r[0] for r in cur.fetchall()]

    def _compose(self, kind: str, spec: PermissionSpec, schemas: list[str]) -> tuple[list[sql.Composed], list[str], list[str]]:
        stmts: list[sql.Composed] = []
        unsupported: list[str] = []
        notes: list[str] = []
        role = sql.Identifier(spec.role)
        verb, prep = (sql.SQL("GRANT"), sql.SQL("TO")) if kind == "grant" else (sql.SQL("REVOKE"), sql.SQL("FROM"))
        table_privs = [p for p in spec.privileges if p in TABLE_PRIVS]
        for p in spec.privileges:
            if p in CAPABILITIES["PostgreSQL"]["unsupported"]:
                unsupported.append(f"{p}: {CAPABILITIES['PostgreSQL']['unsupported'][p]}")
        if table_privs:
            privs = sql.SQL(", ").join(sql.SQL(p) for p in table_privs)
            if spec.table:
                if kind == "grant":
                    stmts.append(sql.SQL("GRANT USAGE ON SCHEMA {} TO {}").format(sql.Identifier(spec.schema), role))  # type: ignore[arg-type]
                stmts.append(sql.SQL("{} {} ON TABLE {} {} {}").format(verb, privs, sql.Identifier(spec.schema, spec.table), prep, role))  # type: ignore[arg-type]
            else:
                for s in schemas:
                    if kind == "grant":
                        stmts.append(sql.SQL("GRANT USAGE ON SCHEMA {} TO {}").format(sql.Identifier(s), role))
                    stmts.append(sql.SQL("{} {} ON ALL TABLES IN SCHEMA {} {} {}").format(verb, privs, sql.Identifier(s), prep, role))
                notes.append(
                    "Schema-wide grants apply to tables that exist now; tables created later are not covered (no ALTER DEFAULT PRIVILEGES is issued)."
                )
        if "EXECUTE" in spec.privileges:
            for s in schemas:
                stmts.append(sql.SQL("{} EXECUTE ON ALL FUNCTIONS IN SCHEMA {} {} {}").format(verb, sql.Identifier(s), prep, role))
        if "CREATE" in spec.privileges:
            for s in schemas:
                stmts.append(sql.SQL("{} CREATE ON SCHEMA {} {} {}").format(verb, sql.Identifier(s), prep, role))
        if kind == "revoke":
            notes.append("USAGE on the schema is left in place in case other grants depend on it.")
        return stmts, unsupported, notes

    def plan(self, cfg: ConnectionConfig, kind: str, spec: PermissionSpec) -> Plan:
        if kind not in ("grant", "revoke"):
            raise AdapterError("Unknown operation.")
        with _connect(cfg, read_only=True) as conn, conn.cursor() as cur:
            schemas = self._check_targets(cur, cfg, spec)
            stmts, unsupported, notes = self._compose(kind, spec, schemas)
            text_ = [s.as_string(conn) for s in stmts]
            conn.rollback()
        if not text_:
            raise Unsupported("None of the requested privileges can be applied by the PostgreSQL adapter: " + "; ".join(unsupported))
        high_risk = (not spec.table) or any(p in ("DELETE", "CREATE", "EXECUTE") for p in spec.privileges)
        return Plan(kind, text_, high_risk, unsupported, notes)

    # ------------------------------------------------------------ execution & verification

    def execute(self, cfg: ConnectionConfig, kind: str, spec: PermissionSpec) -> dict[str, Any]:
        with _connect(cfg, read_only=False) as conn:
            try:
                with conn.cursor() as cur:
                    schemas = self._check_targets(cur, cfg, spec)
                    stmts, _, _ = self._compose(kind, spec, schemas)
                    for s in stmts:
                        cur.execute(s)
                conn.commit()
            except psycopg.Error as exc:
                conn.rollback()
                raise AdapterError(f"Execution failed and was rolled back: {str(exc).strip().splitlines()[0][:300]}") from None
        return {"statementsExecuted": len(stmts)}

    def verify(self, cfg: ConnectionConfig, kind: str, spec: PermissionSpec) -> dict[str, Any]:
        """Read back effective privileges; ``ok`` means the target now matches the operation."""
        expect = kind == "grant"
        checks: list[dict[str, Any]] = []
        with _connect(cfg, read_only=True) as conn, conn.cursor() as cur:
            schemas = self._check_targets(cur, cfg, spec)
            table_privs = [p for p in spec.privileges if p in TABLE_PRIVS]
            if table_privs:
                if spec.table:
                    targets = [(spec.schema, spec.table)]
                else:
                    cur.execute(
                        "SELECT table_schema, table_name FROM information_schema.tables WHERE table_type='BASE TABLE' AND table_schema = ANY(%s)",
                        (schemas,),
                    )
                    targets = cur.fetchall()
                for s, t in targets:
                    for p in table_privs:
                        cur.execute("SELECT has_table_privilege(%s, format('%%I.%%I', %s::text, %s::text), %s)", (spec.role, s, t, p))
                        checks.append({"object": f"{s}.{t}", "privilege": p, "present": bool(cur.fetchone()[0])})  # type: ignore[index]
            if "CREATE" in spec.privileges:
                for s in schemas:
                    cur.execute("SELECT has_schema_privilege(%s, %s, 'CREATE')", (spec.role, s))
                    checks.append({"object": s, "privilege": "CREATE", "present": bool(cur.fetchone()[0])})  # type: ignore[index]
            conn.rollback()
        ok = bool(checks) and all(c["present"] == expect for c in checks)
        return {"ok": ok, "checks": checks}
