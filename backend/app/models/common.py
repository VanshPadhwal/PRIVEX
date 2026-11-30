"""Shared column types and constraint helpers."""

from sqlalchemy import CheckConstraint, String, Text
from sqlalchemy.dialects.postgresql import ARRAY

PRIVILEGES = ("SELECT", "INSERT", "UPDATE", "DELETE", "EXECUTE", "CREATE", "ALTER", "DROP", "ADMIN")
PRIVILEGED = ("CREATE", "ALTER", "DROP", "ADMIN")

IdStr = String(32)
PrivilegeArray = ARRAY(Text)


def in_check(column: str, values: tuple[str, ...], name: str) -> CheckConstraint:
    quoted = ", ".join("'" + v.replace("'", "''") + "'" for v in values)
    return CheckConstraint(f"{column} IN ({quoted})", name=name)


def privileges_check(column: str = "privileges", name: str = "privileges_valid", allow_empty: bool = False) -> CheckConstraint:
    quoted = ", ".join(f"'{p}'" for p in PRIVILEGES)
    cond = f"{column} <@ ARRAY[{quoted}]::text[]"
    if not allow_empty:
        cond += f" AND cardinality({column}) > 0"
    return CheckConstraint(cond, name=name)
