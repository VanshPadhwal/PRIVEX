"""PRIVEX administration CLI (``uv run privex <command>``).

Passwords are always read interactively (or from stdin with --password-stdin); they are never
accepted as command-line arguments, which would leak into shell history and process lists.
"""

from __future__ import annotations

import argparse
import getpass
import sys
from datetime import date

from sqlalchemy import select, text

from app.core.config import get_settings
from app.core.errors import AppError


def _read_password(stdin: bool) -> str:
    if stdin:
        return sys.stdin.readline().rstrip("\n")
    first = getpass.getpass("New password: ")
    if getpass.getpass("Repeat password: ") != first:
        raise SystemExit("Passwords do not match.")
    return first


def cmd_create_admin(args: argparse.Namespace) -> None:
    from app.db.session import get_sessionmaker
    from app.models import Department, Employee, UserAccount
    from app.services import audit
    from app.services.auth import set_password

    with get_sessionmaker()() as db:
        emp = (
            db.get(Employee, args.employee_id)
            if args.employee_id
            else db.scalar(select(Employee).where(Employee.email == args.email.lower()))
        )
        if not emp:
            if not (args.email and args.name):
                raise SystemExit("Employee not found. Pass --email and --name to create a directory record.")
            dept = db.scalar(select(Department).where(Department.code == "SEC"))
            if not dept:
                dept = Department(id="DSEC", name="Security", code="SEC", description="Created by privex create-admin.")
                db.add(dept)
                db.flush()
            emp_id = args.employee_id or f"E{db.execute(text("SELECT nextval('seq_employee')")).scalar():03d}"
            emp = Employee(
                id=emp_id,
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
        user = UserAccount(employee_id=emp.id, email=emp.email.lower(), app_role="governance_admin", is_active=True)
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
            new_state="role=governance_admin (bootstrap CLI)",
        )
        db.commit()
        print(f"Governance administrator account created for {emp.name} <{emp.email}>.")


def cmd_set_password(args: argparse.Namespace) -> None:
    from app.db.session import get_sessionmaker
    from app.models import UserAccount
    from app.services import audit
    from app.services.auth import revoke_all_sessions, set_password

    with get_sessionmaker()() as db:
        user = db.scalar(select(UserAccount).where(UserAccount.email == args.email.lower()))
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


def cmd_seed_demo(args: argparse.Namespace) -> None:
    """Load the demo organisation and write generated demo passwords to a local, git-ignored file."""
    import os
    from pathlib import Path

    from app.db.session import get_sessionmaker
    from app.services.seed import SeedError, load_demo

    settings = get_settings()
    if settings.env == "production" or not settings.demo_mode:
        raise SystemExit("seed-demo requires PRIVEX_DEMO_MODE=true and a non-production environment.")
    with get_sessionmaker()() as db:
        try:
            creds = load_demo(db)
        except SeedError as e:
            raise SystemExit(str(e)) from None
    out = Path(args.credentials_file)
    lines = ["# PRIVEX demo accounts (generated). Local use only; never commit or share.", "# email\tpassword\trole"]
    for email, pw in sorted(creds.items()):
        lines.append(f"{email}\t{pw}\t{'governance_admin' if email.startswith('ananya.iyer') else 'employee'}")
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    try:
        os.chmod(out, 0o600)
    except OSError:
        pass
    print(f"Demo organisation loaded. {len(creds)} demo sign-in accounts; passwords written to {out.resolve()}")


def cmd_verify_audit(_: argparse.Namespace) -> None:
    from app.db.session import get_sessionmaker
    from app.services.audit import verify_chain

    with get_sessionmaker()() as db:
        r = verify_chain(db)
    print(
        ("OK" if r.ok else "BROKEN") + f": {r.events} events verified" + ("" if r.ok else f"; first bad seq {r.first_bad_seq}: {r.reason}")
    )
    if not r.ok:
        raise SystemExit(2)


def cmd_run_jobs(_: argparse.Namespace) -> None:
    from app.jobs.scheduler import run_jobs_once

    print(run_jobs_once())


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="privex", description="PRIVEX administration")
    sub = p.add_subparsers(dest="command", required=True)

    a = sub.add_parser("create-admin", help="Create the first governance administrator (prompts for a password)")
    a.add_argument("--employee-id")
    a.add_argument("--email")
    a.add_argument("--name")
    a.add_argument("--title")
    a.add_argument("--password-stdin", action="store_true", help="Read the password from stdin (automation)")
    a.set_defaults(fn=cmd_create_admin)

    s = sub.add_parser("set-password", help="Set an account password (prompts)")
    s.add_argument("email")
    s.add_argument("--activate", action="store_true")
    s.add_argument("--password-stdin", action="store_true")
    s.set_defaults(fn=cmd_set_password)

    d = sub.add_parser("seed-demo", help="Load the demo organisation into an empty database (demo mode only)")
    d.add_argument("--credentials-file", default=".demo-credentials")
    d.set_defaults(fn=cmd_seed_demo)

    v = sub.add_parser("verify-audit", help="Verify the audit hash chain")
    v.set_defaults(fn=cmd_verify_audit)

    g = sub.add_parser("grant-app-role", help="Create/update the least-privileged runtime database role (idempotent)")
    g.set_defaults(fn=cmd_grant_app_role)

    j = sub.add_parser("run-jobs", help="Run every background job once")
    j.set_defaults(fn=cmd_run_jobs)
    return p


def main(argv: list[str] | None = None) -> None:
    get_settings()
    args = build_parser().parse_args(argv)
    args.fn(args)


if __name__ == "__main__":
    main()
