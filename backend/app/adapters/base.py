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
        "test_connection": True, "discover": True, "grant": True, "revoke": True, "verify": True,
        "privileges": {"SELECT": "table", "INSERT": "table", "UPDATE": "table", "DELETE": "table", "EXECUTE": "functions in schema", "CREATE": "schema"},
        "unsupported": {"ALTER": "PostgreSQL has no ALTER privilege; schema changes require table ownership.",
                        "DROP": "PostgreSQL has no DROP privilege; dropping requires ownership.",
                        "ADMIN": "Superuser / ownership cannot be granted by a least-privileged connector."},
        "scopes": ["table", "schema", "database (expanded to every non-system schema)"],
    },
    "MySQL": {"status": "designed, not implemented", "notes": "GRANT priv ON db.table TO 'user'@'host'; requires GRANT OPTION; verify via information_schema.TABLE_PRIVILEGES. Host-qualified accounts must be mapped explicitly."},
    "SQL Server": {"status": "designed, not implemented", "notes": "GRANT on schema/object to database users; roles via ALTER ROLE ... ADD MEMBER; verify via sys.database_permissions. Requires a contained or mapped login."},
    "Oracle": {"status": "designed, not implemented", "notes": "Object grants need the owner or GRANT ANY OBJECT PRIVILEGE (too broad for least privilege); prefer grants to roles by the schema owner. Verify via DBA_TAB_PRIVS."},
    "MongoDB": {"status": "designed, not implemented", "notes": "Privileges are role actions on {db, collection} resources (grantRolesToUser / createRole); no table/schema model. Verify via usersInfo / rolesInfo."},
}
