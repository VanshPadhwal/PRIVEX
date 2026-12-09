"""Database adapter framework.

An adapter turns a *validated* permission specification into engine-native statements, executes
them in a transaction on a governed database, and verifies the result by reading the engine's
catalogue. Adapters never accept SQL text from users: statements are composed from identifiers that
were checked against the target's catalogue and quoted by the driver.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Protocol

IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_$]{0,62}$")


class AdapterError(Exception):
    """Connection or execution failure (message is safe to show; never includes secrets)."""


class Unsupported(AdapterError):
    """The engine or this adapter cannot perform the requested operation."""


@dataclass(frozen=True)
class ConnectionConfig:
    host: str
    port: int
    dbname: str
    username: str
    password: str
    ssl_mode: str = "prefer"
    connect_timeout: int = 5
    # IP address vetted by the SSRF guard; adapters connect to it (host stays for TLS verification).
    hostaddr: str | None = None

    def __repr__(self) -> str:  # never print the password
        return f"ConnectionConfig(host={self.host!r}, port={self.port}, dbname={self.dbname!r}, username={self.username!r}, password='***')"


@dataclass
class TestResult:
    ok: bool
    server_version: str | None = None
    current_user: str | None = None
    is_superuser: bool | None = None
    warnings: list[str] = field(default_factory=list)
    error: str | None = None


@dataclass
class PermissionSpec:
    """Validated request: privileges on a scope, for an existing role in the target database."""

    role: str
    privileges: list[str]
    schema: str | None
    table: str | None

    def validate(self) -> None:
        for name in (self.role, self.schema, self.table):
            if name is not None and not IDENT.match(name):
                raise AdapterError(f"Invalid identifier: {name!r}")


@dataclass
class Plan:
    kind: str  # grant | revoke
    statements: list[str]
    high_risk: bool
    unsupported: list[str]
    notes: list[str]


class Adapter(Protocol):
    engine: str
    capabilities: dict[str, Any]

    def test_connection(self, cfg: ConnectionConfig) -> TestResult: ...
    def discover(self, cfg: ConnectionConfig) -> dict[str, Any]: ...
    def plan(self, cfg: ConnectionConfig, kind: str, spec: PermissionSpec) -> Plan: ...
    def execute(self, cfg: ConnectionConfig, kind: str, spec: PermissionSpec) -> dict[str, Any]: ...
    def verify(self, cfg: ConnectionConfig, kind: str, spec: PermissionSpec) -> dict[str, Any]: ...


# Capability matrix for every engine PRIVEX models. Only PostgreSQL is implemented and tested.
CAPABILITIES: dict[str, dict[str, Any]] = {
    "PostgreSQL": {
        "status": "implemented",
        "transactional_grants": True,
        "test_connection": True,
        "discover": True,
        "grant": True,
        "revoke": True,
        "verify": True,
        "privileges": {
            "SELECT": "table",
            "INSERT": "table",
            "UPDATE": "table",
            "DELETE": "table",
            "EXECUTE": "functions in schema",
            "CREATE": "schema",
        },
        "unsupported": {
            "ALTER": "PostgreSQL has no ALTER privilege; schema changes require table ownership.",
            "DROP": "PostgreSQL has no DROP privilege; dropping requires ownership.",
            "ADMIN": "Superuser / ownership cannot be granted by a least-privileged connector.",
        },
        "scopes": ["table", "schema", "database (expanded to every non-system schema)"],
    },
    # Designs only (docs/ADAPTER_DESIGNS.md). The server refuses connections for these engines.
    "MySQL": {
        "status": "designed, not implemented",
        "design": "docs/ADAPTER_DESIGNS.md#mysql-80--84",
        "transactional_grants": False,
        "notes": "GRANT priv ON db.table TO 'user'@'host' with GRANT OPTION held by the connector; verify via mysql.tables_priv / mysql.db. "
        "GRANT/REVOKE commit implicitly, so execution needs compensation. Host-qualified accounts must be mapped explicitly.",
        "planned_privileges": {
            "SELECT": "table / database",
            "INSERT": "table / database",
            "UPDATE": "table / database",
            "DELETE": "table / database",
            "CREATE": "database",
            "ALTER": "table / database",
            "DROP": "table / database",
            "EXECUTE": "database",
        },
        "planned_unsupported": {"ADMIN": "Requires ALL PRIVILEGES WITH GRANT OPTION, CREATE USER or SYSTEM_USER."},
    },
    "SQL Server": {
        "status": "designed, not implemented",
        "design": "docs/ADAPTER_DESIGNS.md#microsoft-sql-server-2019--2022",
        "transactional_grants": True,
        "notes": "GRANT on OBJECT::/SCHEMA:: to database users or roles inside a transaction; never DENY; verify via sys.database_permissions. "
        "Connector must not be db_securityadmin or db_owner.",
        "planned_privileges": {
            "SELECT": "object / schema",
            "INSERT": "object / schema",
            "UPDATE": "object / schema",
            "DELETE": "object / schema",
            "EXECUTE": "schema / procedure",
            "CREATE": "CREATE TABLE + ALTER on schema",
            "ALTER": "schema / object",
        },
        "planned_unsupported": {
            "DROP": "No separate permission; implied by ALTER/CONTROL.",
            "ADMIN": "CONTROL / db_owner are not delegated.",
        },
    },
    "Oracle": {
        "status": "designed, not implemented",
        "design": "docs/ADAPTER_DESIGNS.md#oracle-database-19c--23ai",
        "transactional_grants": False,
        "notes": "Object privileges granted to the connector WITH GRANT OPTION by each schema owner (never GRANT ANY OBJECT PRIVILEGE); "
        "schema scope enumerates tables; verify via ALL_TAB_PRIVS. GRANT/REVOKE are DDL and commit implicitly.",
        "planned_privileges": {
            "SELECT": "object",
            "INSERT": "object",
            "UPDATE": "object",
            "DELETE": "object",
            "EXECUTE": "procedure / package",
            "ALTER": "table",
        },
        "planned_unsupported": {
            "CREATE": "Only via CREATE ANY TABLE (too broad).",
            "DROP": "Only via DROP ANY TABLE (too broad).",
            "ADMIN": "DBA / GRANT ANY are not delegated.",
        },
    },
    "MongoDB": {
        "status": "designed, not implemented",
        "design": "docs/ADAPTER_DESIGNS.md#mongodb-6--7",
        "transactional_grants": False,
        "notes": "One PRIVEX-owned role per grant (createRole + grantRolesToUser) with actions on {db, collection}; verify via usersInfo/rolesInfo. "
        "The grantRole action cannot be limited, so managed mode needs a separate security review.",
        "planned_privileges": {
            "SELECT": "find",
            "INSERT": "insert",
            "UPDATE": "update",
            "DELETE": "remove",
            "CREATE": "createCollection, createIndex",
            "DROP": "dropCollection, dropIndex",
            "ALTER": "collMod",
        },
        "planned_unsupported": {"EXECUTE": "No stored-procedure model.", "ADMIN": "userAdmin / dbAdmin / root are not delegated."},
    },
}
