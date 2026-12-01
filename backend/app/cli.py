"""PRIVEX administration CLI (``uv run privex <command>``).

Passwords are always read interactively (or from stdin with --password-stdin); they are never
accepted as command-line arguments, which would leak into shell history and process lists.

Commands that act inside one organisation take ``--org <workspace address>``; it may be omitted
when exactly one organisation exists.
"""

from __future__ import annotations

import argparse
import getpass
import sys
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError


def _read_password(stdin: bool) -> str:
    if stdin:
        return sys.stdin.readline().rstrip("\n")
    first = getpass.getpass("New password: ")
    if getpass.getpass("Repeat password: ") != first:
        raise SystemExit("Passwords do not match.")
    return first


def _org_session(slug: str | None) -> tuple[Session, object]:
    """A session bound to one organisation (by workspace address, or the only one)."""
    from app.db.session import get_sessionmaker, set_tenant
    from app.models import Organization

    db = get_sessionmaker()()
    orgs = db.scalars(select(Organization).order_by(Organization.id)).all()
    if slug:
        org = next((o for o in orgs if o.slug == slug), None)
        if not org:
            db.close()
            raise SystemExit(f"No organisation with the address {slug!r}.")
    elif len(orgs) == 1:
        org = orgs[0]
    else:
        db.close()
        raise SystemExit(
            "No organisation exists yet: run `privex create-org` first."
            if not orgs
            else "Several organisations exist: pass --org <workspace address>."
        )
    db.commit()
    set_tenant(db, org.id)
    return db, org


def cmd_create_org(args: argparse.Namespace) -> None:
    from app.db.session import get_sessionmaker
    from app.services.tenancy import create_organization

    with get_sessionmaker()() as db:
        password = None if args.activation_link else _read_password(args.password_stdin)
        try:
            org, user, token = create_organization(
                db,
                name=args.name,
                slug=args.slug,
                owner_name=args.owner_name,
                owner_email=args.owner_email,
                plan=args.plan,
                owner_password=password,
                actor="operator CLI",
            )
            db.commit()
        except AppError as e:
            raise SystemExit(e.message) from None
        print(f"Organisation {org.name!r} created at address {org.slug!r} (plan {org.plan}); owner {user.email}.")
        if token:
            print(f"One-time activation link for the owner (valid {get_settings().activation_token_hours} h): /activate?token={token}")


def cmd_create_admin(args: argparse.Namespace) -> None:
    from app.models import Department, Employee, UserAccount
    from app.services import audit
    from app.services.auth import email_registered, set_password
    from app.services.tenancy import _new_department_id, _new_employee_id

    db, _org = _org_session(args.org)
    with db:
        emp = (
            db.get(Employee, args.employee_id)
            if args.employee_id
            else db.scalar(select(Employee).where(Employee.email == (args.email or "").lower()))
        )
        if not emp:
            if not (args.email and args.name):
                raise SystemExit("Employee not found. Pass --email and --name to create a directory record.")
            dept = db.scalar(select(Department).where(Department.code == "SEC"))
            if not dept:
                dept = Department(id=_new_department_id(db), name="Security", code="SEC", description="Created by privex create-admin.")
                db.add(dept)
                db.flush()
            emp = Employee(
                id=args.employee_id or _new_employee_id(db),
                name=args.name,
                email=args.email.lower(),
                title=args.title or "Governance Administrator",
                department_id=dept.id,
                hire_date=date.today(),
            )
            db.add(emp)
            db.flush()
        if db.scalar(select(UserAccount).where(UserAccount.employee_id == emp.id)):
            raise SystemExit(f"{emp.email} already has an account. Use set-password or the admin UI.")
        if email_registered(db, emp.email):
            raise SystemExit("That e-mail address is already used by another PRIVEX account.")
        role = "org_owner" if args.owner else "governance_admin"
        user = UserAccount(employee_id=emp.id, email=emp.email.lower(), app_role=role, is_active=True)
        db.add(user)
        db.flush()
        try:
            set_password(db, user, _read_password(args.password_stdin))
        except AppError as e:
            raise SystemExit(e.message) from None
        audit.record(
            db,
            action="ACCOUNT_CREATED",
            actor_id="system",
            employee_id=emp.id,
            resource="account",
            new_state=f"role={role} (bootstrap CLI)",
        )
        db.commit()
        print(f"{'Organisation owner' if args.owner else 'Governance administrator'} account created for {emp.name} <{emp.email}>.")


def cmd_set_password(args: argparse.Namespace) -> None:
    from app.db.session import get_sessionmaker
    from app.services import audit
    from app.services.auth import find_account_by_email, revoke_all_sessions, set_password

    with get_sessionmaker()() as db:
        user = find_account_by_email(db, args.email)
        if not user:
            raise SystemExit("No account with that email.")
        try:
            set_password(db, user, _read_password(args.password_stdin))
        except AppError as e:
            raise SystemExit(e.message) from None
        if args.activate:
            user.is_active = True
        revoke_all_sessions(db, user, actor_id="system", reason="Password set from CLI.", ip=None)
        audit.record(db, action="PASSWORD_SET_CLI", actor_id="system", employee_id=user.employee_id, resource="account")
        db.commit()
        print("Password updated; existing sessions were signed out.")


def cmd_grant_app_role(args: argparse.Namespace) -> None:
    """Create/update the least-privileged runtime role (from PRIVEX_DATABASE_URL) using the owner URL."""
    from app.db.roles import ensure_app_role

    s = get_settings()
    if not s.migration_database_url:
        raise SystemExit("Set PRIVEX_MIGRATION_DATABASE_URL (owner account) and a separate PRIVEX_DATABASE_URL role.")
    try:
        for line in ensure_app_role(s.migration_database_url.get_secret_value(), s.database_url.get_secret_value()):
            print(line)
    except ValueError as e:
        raise SystemExit(str(e)) from None


DEMO_SLUG = "veridian-demo"


def cmd_seed_demo(args: argparse.Namespace) -> None:
    """Load the demo organisation and write generated demo passwords to a local, git-ignored file."""
    import os
    from pathlib import Path

    from app.db.session import get_sessionmaker, set_tenant
    from app.models import Organization
    from app.services.seed import SeedError, load_demo

    settings = get_settings()
    if settings.env == "production" or not settings.demo_mode:
        raise SystemExit("seed-demo requires PRIVEX_DEMO_MODE=true and a non-production environment.")
    with get_sessionmaker()() as db:
        org = db.scalar(select(Organization).where(Organization.slug == DEMO_SLUG))
        if org is None:
            org = Organization(name="Veridian Finserv (demo)", slug=DEMO_SLUG, plan="enterprise", is_demo=True)
            db.add(org)
            db.flush()
        set_tenant(db, org.id)
        try:
            creds = load_demo(db)
        except SeedError as e:
            raise SystemExit(str(e)) from None
    out = Path(args.credentials_file)
    lines = ["# PRIVEX demo accounts (generated). Local use only; never commit or share.", "# email\tpassword\trole"]
    for email, pw in sorted(creds.items()):
        lines.append(f"{email}\t{pw}\t{'org_owner' if email.startswith('ananya.iyer') else 'employee'}")
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    try:
        os.chmod(out, 0o600)
    except OSError:
        pass
    print(f"Demo organisation loaded at address {DEMO_SLUG!r}. {len(creds)} demo sign-in accounts; passwords written to {out.resolve()}")


def cmd_verify_audit(args: argparse.Namespace) -> None:
    from app.db.session import get_sessionmaker, set_tenant
    from app.models import Organization
    from app.services.audit import verify_chain

    broken = False
    with get_sessionmaker()() as db:
        orgs = db.scalars(select(Organization).order_by(Organization.id)).all()
        db.commit()
        for org in orgs:
            if args.org and org.slug != args.org:
                continue
            set_tenant(db, org.id)
            r = verify_chain(db)
            db.commit()
            print(
                f"{org.slug}: "
                + ("OK" if r.ok else "BROKEN")
                + f": {r.events} events verified"
                + ("" if r.ok else f"; first bad seq {r.first_bad_seq}: {r.reason}")
                + (f"; head {r.head_hash}" if r.ok and r.head_hash else "")
            )
            broken |= not r.ok
    if broken:
        raise SystemExit(2)


def cmd_run_jobs(_: argparse.Namespace) -> None:
    from app.jobs.scheduler import run_jobs_once

    print(run_jobs_once())


def cmd_org(args: argparse.Namespace) -> None:
    from app.db.session import get_sessionmaker
    from app.models import Organization
    from app.services import tenancy

    if args.action == "list":
        with get_sessionmaker()() as db:
            for o in db.scalars(select(Organization).order_by(Organization.id)):
                extra = f" retention until {o.retention_until:%Y-%m-%d}" if o.retention_until else ""
                print(f"{o.id}\t{o.slug}\t{o.status}\t{o.plan}\t{o.name}{extra}")
        return
    if not args.slug:
        raise SystemExit("Pass --slug <workspace address>.")
    if args.action == "purge":
        from app.services.purge import purge_organization

        s = get_settings()
        if not s.migration_database_url:
            raise SystemExit("Purging needs PRIVEX_MIGRATION_DATABASE_URL (the owner account).")
        confirm = args.confirm if args.confirm is not None else input(f"Type {args.slug!r} to purge it permanently: ").strip()
        try:
            r = purge_organization(s.migration_database_url.get_secret_value(), args.slug, confirm=confirm)
        except ValueError as e:
            raise SystemExit(str(e)) from None
        print(f"Purged organisation {r.slug} (id {r.org_id}): {sum(r.rows.values())} rows removed.")
        return
    with get_sessionmaker()() as db:
        org = db.scalar(select(Organization).where(Organization.slug == args.slug))
        if not org:
            raise SystemExit("No such organisation.")
        org_id = org.id
        db.commit()
        try:
            o = tenancy.set_status(db, org_id, "suspended" if args.action == "suspend" else "active", args.reason or "")
        except AppError as e:
            raise SystemExit(e.message) from None
        print(f"{o.slug}: {o.status}")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="privex", description="PRIVEX administration")
    sub = p.add_subparsers(dest="command", required=True)

    o = sub.add_parser("create-org", help="Create an organisation and its owner")
    o.add_argument("--name", required=True)
    o.add_argument("--slug", required=True, help="Workspace address (lower-case letters, digits, hyphens)")
    o.add_argument("--owner-email", required=True)
    o.add_argument("--owner-name", required=True)
    o.add_argument("--plan", default="starter", choices=["starter", "professional", "business", "enterprise"])
    o.add_argument("--activation-link", action="store_true", help="Print a one-time activation link instead of setting a password")
    o.add_argument("--password-stdin", action="store_true")
    o.set_defaults(fn=cmd_create_org)

    a = sub.add_parser("create-admin", help="Create a governance administrator in an organisation (prompts for a password)")
    a.add_argument("--org")
    a.add_argument("--employee-id")
    a.add_argument("--email")
    a.add_argument("--name")
    a.add_argument("--title")
    a.add_argument("--owner", action="store_true", help="Make the account an organisation owner")
    a.add_argument("--password-stdin", action="store_true", help="Read the password from stdin (automation)")
    a.set_defaults(fn=cmd_create_admin)

    s = sub.add_parser("set-password", help="Set an account password (prompts)")
    s.add_argument("email")
    s.add_argument("--activate", action="store_true")
    s.add_argument("--password-stdin", action="store_true")
    s.set_defaults(fn=cmd_set_password)

    d = sub.add_parser("seed-demo", help="Load the demo organisation (demo mode only)")
    d.add_argument("--credentials-file", default=".demo-credentials")
    d.set_defaults(fn=cmd_seed_demo)

    v = sub.add_parser("verify-audit", help="Verify each organisation's audit hash chain")
    v.add_argument("--org")
    v.set_defaults(fn=cmd_verify_audit)

    g = sub.add_parser("grant-app-role", help="Create/update the least-privileged runtime database role (idempotent)")
    g.set_defaults(fn=cmd_grant_app_role)

    j = sub.add_parser("run-jobs", help="Run every background job once (for every organisation)")
    j.set_defaults(fn=cmd_run_jobs)

    m = sub.add_parser("org", help="Platform operator: list, suspend, reactivate or purge organisations")
    m.add_argument("action", choices=["list", "suspend", "reactivate", "purge"])
    m.add_argument("--slug")
    m.add_argument("--reason")
    m.add_argument("--confirm", help="Workspace address, to confirm a purge without a prompt")
    m.set_defaults(fn=cmd_org)
    return p


def main(argv: list[str] | None = None) -> None:
    get_settings()
    args = build_parser().parse_args(argv)
    args.fn(args)
