"""Application roles and the permissions they carry (per organisation).

The server is the only authority: a user's built-in role (``user_accounts.app_role``) and optional
custom role (``org_roles``) are read from the database on every request, never from the client.

``governance.admin`` is the broad permission held by organisation owners and administrators; it is
what the pre-tenancy code called "governance administrator". The narrower permissions let an
organisation delegate parts of the work (connectors, risk, audit) without handing out full control.
Data owners are not a role: ownership of a database is derived from ``database_owners``.
"""

from __future__ import annotations

# Every permission an organisation can grant. Keys are stable API values.
PERMISSIONS: dict[str, str] = {
    "org.manage": "Manage the organisation: settings, policies, deletion",
    "members.manage": "Invite, remove and assign roles to members; manage custom roles",
    "governance.admin": "Full governance administration: directory, inventory, any access decision, settings",
    "org.read_all": "Read all governance data in the organisation (directory, grants, requests, findings)",
    "connectors.manage": "Create, test and configure database connections; plan permission changes",
    "connectors.execute": "Approve and execute planned database permission changes",
    "risk.manage": "Triage, annotate and remediate risk findings",
    "reviews.manage": "Create and run access review campaigns",
    "audit.read": "Read, export and verify the organisation's audit trail",
}

BUILTIN_ROLES: dict[str, tuple[str, frozenset[str]]] = {
    "org_owner": ("Organisation owner", frozenset(PERMISSIONS)),
    "governance_admin": ("Organisation administrator", frozenset(PERMISSIONS) - {"org.manage"}),
    "db_admin": ("Database administrator", frozenset({"connectors.manage", "connectors.execute", "org.read_all"})),
    "security_officer": ("Security officer", frozenset({"risk.manage", "reviews.manage", "audit.read", "org.read_all"})),
    "auditor": ("Auditor (read-only)", frozenset({"audit.read", "org.read_all"})),
    "employee": ("Employee", frozenset()),
}
APP_ROLES = tuple(BUILTIN_ROLES)
# Roles that may administer members and therefore must always have at least one active holder.
ADMIN_ROLES = ("org_owner", "governance_admin")


def permissions_for(app_role: str, custom_permissions: list[str] | None = None) -> frozenset[str]:
    base = BUILTIN_ROLES.get(app_role, ("", frozenset()))[1]
    extra = frozenset(p for p in (custom_permissions or []) if p in PERMISSIONS)
    return base | extra


def validate_permissions(perms: list[str]) -> list[str]:
    bad = sorted({p for p in perms if p not in PERMISSIONS})
    if bad:
        raise ValueError(f"Unknown permission: {', '.join(bad)}")
    # org.manage stays with organisation owners: a custom role cannot be made an owner by the back door.
    if "org.manage" in perms:
        raise ValueError("org.manage is reserved for the organisation owner role.")
    return sorted(set(perms))
