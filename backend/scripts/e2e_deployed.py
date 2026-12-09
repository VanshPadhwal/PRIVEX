"""End-to-end check of a running PRIVEX deployment against the sample target PostgreSQL.

Walks the full governance workflow through the public API (as the browser does, with session
cookies and CSRF tokens) and checks the resulting privileges directly in the target database.

    cd backend
    uv run python scripts/e2e_deployed.py --base http://127.0.0.1:8080

Requirements:
- the stack runs with demo data (`privex seed-demo`), and `.demo-credentials` is in this directory;
- the sample target database runs (`docker compose --profile connectors up -d`) with the
  connector password set (docs/DATABASE_ADAPTERS.md).

Strict connector destination approval: PRIVEX connects only to destinations an organisation owner
has approved (engine + host/IP + port), and a host name that resolves to a private address also
needs its IP or network approved. This script NEVER requests or approves a destination. It checks
that an unapproved destination is refused and audited; the real-database steps (7-9, revocation)
run only once an owner has approved the destination in Administration > Connector Destinations
(see DEMO_GUIDE.md, scenario 10b). With --require-connector a missing approval is a failure;
otherwise those steps are reported as skipped.

Passwords are read from files and environment variables and are never printed. The script
creates a new joiner, an account, a database role in the *sample* target database and PRIVEX
records (request, grant, operations, audit events). It never deletes data. It moves the demo
clock forward to test expiry and restores it afterwards.
"""

from __future__ import annotations

import argparse
import os
import secrets
import subprocess
import sys
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]
RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(f"  {'PASS' if ok else 'FAIL'}  {name}{(' - ' + detail) if detail else ''}", flush=True)


def env_value(key: str) -> str:
    if os.environ.get(key):
        return os.environ[key]
    for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip()
    raise SystemExit(f"{key} not set")


def demo_password(email: str, creds: Path) -> str:
    for line in creds.read_text(encoding="utf-8").splitlines():
        parts = line.split("\t")
        if parts and parts[0] == email:
            return parts[1]
    raise SystemExit(f"no demo credentials for {email}")


def target_sql(sql: str) -> str:
    """Run SQL in the sample target database as its administrator (outside PRIVEX, like a DBA)."""
    # The SQL is built only from values this script generates (role names, fixed table names).
    r = subprocess.run(  # noqa: S603
        ["docker", "compose", "exec", "-T", "target-pg", "psql", "-U", "target_admin", "-d", "analytics", "-tAc", sql],  # noqa: S607
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    return r.stdout.strip()


class Client:
    def __init__(self, base: str):
        # Send Origin on every request, exactly as a browser does for same-origin writes.
        self.c = httpx.Client(base_url=base, timeout=30, headers={"Origin": base.rstrip("/")})

    def login(self, email: str, password: str) -> int:
        return self.c.post("/api/auth/login", json={"email": email, "password": password}).status_code

    def _csrf(self) -> dict[str, str]:
        return {"X-CSRF-Token": self.c.cookies.get("privex_csrf") or ""}

    def get(self, url: str, **kw):  # type: ignore[no-untyped-def]
        return self.c.get(url, **kw)

    def post(self, url: str, body: dict | None = None, csrf: bool = True):  # type: ignore[no-untyped-def]
        return self.c.post(url, json=body or {}, headers=self._csrf() if csrf else {})

    def put(self, url: str, body: dict):  # type: ignore[no-untyped-def]
        return self.c.put(url, json=body, headers=self._csrf())

    def patch(self, url: str, body: dict):  # type: ignore[no-untyped-def]
        return self.c.patch(url, json=body, headers=self._csrf())


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8080")
    ap.add_argument("--credentials", default=str(Path(__file__).resolve().parents[1] / ".demo-credentials"))
    ap.add_argument("--target-host", default="target-pg", help="connector host as seen from the API container")
    ap.add_argument("--target-port", type=int, default=5432)
    ap.add_argument("--require-connector", action="store_true", help="fail (instead of skip) if the connector destination is not approved")
    a = ap.parse_args()
    creds = Path(a.credentials)
    run = time.strftime("%H%M%S")
    role = f"e2e_analyst_{run}"
    ADMIN, OWNER = "ananya.iyer@veridian.example", "karthik.rao@veridian.example"

    print("1. Administrator creates an employee account")
    admin = Client(a.base)
    check("admin signs in", admin.login(ADMIN, demo_password(ADMIN, creds)) == 200)
    email = f"e2e.analyst.{run}@veridian.example"
    r = admin.post("/api/people", {"name": f"E2E Analyst {run}", "email": email, "title": "Data Analyst", "department_id": "DATA"})
    check("joiner created", r.status_code == 201, r.text[:120])
    emp_id = r.json()["id"]
    r = admin.post("/api/admin/accounts", {"employee_id": emp_id, "app_role": "employee"})
    check("account created with one-time activation link", r.status_code == 201 and "activation_token" in r.json())
    token = r.json()["activation_token"]
    account_id = r.json()["account"]["id"]

    print("2. Employee activates the account and signs in")
    emp_pw = secrets.token_urlsafe(18)
    anon = Client(a.base)
    check(
        "activation sets the password",
        anon.post("/api/auth/activate", {"token": token, "new_password": emp_pw}, csrf=False).status_code == 204,
    )
    check(
        "activation link cannot be reused",
        anon.post("/api/auth/activate", {"token": token, "new_password": emp_pw + "x"}, csrf=False).status_code in (400, 401, 422),
    )
    emp = Client(a.base)
    check("employee signs in with real credentials", emp.login(email, emp_pw) == 200)
    check("wrong password refused", Client(a.base).login(email, emp_pw + "wrong") == 401)

    print("3. Employee requests access")
    body = {
        "database_id": "DB06",
        "schema_name": "marts",
        "table_name": "dim_customers",
        "privileges": ["SELECT"],
        "duration_hours": 24,
        "justification": "End-to-end check: customer segmentation analysis for the quarterly review.",
    }
    r = emp.post("/api/requests", body)
    check("request submitted", r.status_code == 201, r.text[:120])
    req_id = r.json()["id"]

    print("   Negative checks with the employee's real session")
    check("employee cannot approve own request", emp.post(f"/api/requests/{req_id}/decision", {"approve": True}).status_code == 403)
    check("employee cannot list accounts", emp.get("/api/admin/accounts").status_code == 403)
    check(
        "employee cannot create accounts",
        emp.post("/api/admin/accounts", {"employee_id": emp_id, "app_role": "governance_admin"}).status_code == 403,
    )
    check("write without CSRF token refused", emp.post("/api/requests", body, csrf=False).status_code == 403)
    check(
        "write with forged CSRF token refused",
        emp.c.post("/api/requests", json=body, headers={"X-CSRF-Token": "forged"}).status_code == 403,
    )
    check(
        "cross-origin write refused",
        emp.c.post("/api/requests", json=body, headers={**emp._csrf(), "Origin": "https://evil.example"}).status_code == 403,
    )
    check("employee sees no connectors", emp.get("/api/connectors").json() == [])
    check("employee cannot verify audit chain", emp.get("/api/audit/verify").status_code == 403)
    check("employee cannot move the demo clock", emp.put("/api/system/demo-clock", {"offset_hours": 1}).status_code == 403)
    check(
        "role cannot be smuggled into a request body",
        emp.post("/api/requests", {**body, "app_role": "governance_admin"}).status_code == 422,
    )

    print("4-6. Database owner signs in, reviews and approves")
    owner = Client(a.base)
    check("owner signs in", owner.login(OWNER, demo_password(OWNER, creds)) == 200)
    pending = [x for x in owner.get("/api/state").json()["requests"] if x["id"] == req_id]
    check("owner sees the pending request", bool(pending) and pending[0]["status"] == "Pending")
    r = owner.post(f"/api/requests/{req_id}/decision", {"approve": True, "comment": "Approved for the quarterly review (E2E)."})
    check("owner approves", r.status_code == 200 and r.json()["status"] == "Approved", r.text[:120])
    grant_id = r.json()["grantId"]
    check("approved twice is rejected", owner.post(f"/api/requests/{req_id}/decision", {"approve": True}).status_code == 409)
    # Self-approval: the administrator requests access for herself and tries to approve it.
    r = admin.post(
        "/api/requests",
        {**body, "table_name": "fct_transactions", "justification": "E2E self-approval check: the admin must not approve this herself."},
    )
    if r.status_code == 201:
        check(
            "administrator cannot approve own request",
            admin.post(f"/api/requests/{r.json()['id']}/decision", {"approve": True}).status_code == 403,
        )
        admin.post(f"/api/requests/{r.json()['id']}/cancel")
    else:
        check("administrator self-request created for the self-approval check", False, r.text[:120])

    print("7-9. Connector: plan, approve, execute, verify in PostgreSQL")
    target_sql(f"CREATE ROLE {role} NOLOGIN")  # the DBA's existing role for this person; PRIVEX never creates roles
    conns = [c for c in admin.get("/api/connectors").json() if c["databaseId"] == "DB06"]
    pw = env_value("TARGET_PG_CONNECTOR_PASSWORD")
    if conns:
        cid = conns[0]["id"]
        r = admin.patch(
            f"/api/connectors/{cid}",
            {"host": a.target_host, "port": a.target_port, "dbname": "analytics", "username": "privex_connector", "password": pw},
        )
        check("connection points at the deployed target", r.status_code == 200, r.text[:120])
    else:
        r = admin.post(
            "/api/connectors",
            {
                "database_id": "DB06",
                "host": a.target_host,
                "port": a.target_port,
                "dbname": "analytics",
                "username": "privex_connector",
                "password": pw,
                "ssl_mode": "disable",
            },
        )
        check("connection created (read-only)", r.status_code == 201 and r.json()["mode"] == "read_only", r.text[:120])
        cid = r.json()["id"]
    # Destination approval comes first: an unapproved destination must be refused, with a reason,
    # and the refused attempt must be audited. This script never approves destinations itself.
    print("7a. Connector destination approval")
    check("employee cannot list connector destinations", emp.get("/api/org/connector-destinations").status_code == 403)
    probe = owner.post(f"/api/connectors/{cid}/test")
    code = probe.json().get("error", {}).get("code", "") if probe.status_code == 422 else ""
    destination_ok = probe.status_code == 200
    if not destination_ok:
        check("unapproved destination is refused with a reason", code.startswith("destination_"), f"{probe.status_code} {code}")
        events = admin.get("/api/audit", params={"limit": 50}).json().get("events", [])
        check(
            "refused connection attempt is audited",
            any(e["action"] == "DB_CONNECTION_ATTEMPT" and e["newState"] == "refused" for e in events),
        )
        message = f"destination not approved ({code}); approve it as an owner (DEMO_GUIDE.md, scenario 10b) and re-run"
        if a.require_connector:
            check("connector destination approved", False, message)
        else:
            print(f"  SKIP  real-database steps 7-9 and revocation: {message}", flush=True)
    else:
        check("approved destination: connection allowed", True)
    if destination_ok:
        t = owner.post(f"/api/connectors/{cid}/test").json()
        check("connection test by owner", t.get("ok") is True and t.get("isSuperuser") is False, str(t.get("error") or ""))
        d = owner.post(f"/api/connectors/{cid}/discover").json()
        check("discovery finds the target role", any(x["role"] == role for x in d.get("roles", [])))
        check(
            "connection secret never returned",
            "password" not in str(admin.get("/api/connectors").json()).lower() or pw not in admin.get("/api/connectors").text,
        )
        check(
            "PostgreSQL has no privilege before execution",
            target_sql(f"SELECT has_table_privilege('{role}', 'marts.dim_customers', 'SELECT')") == "f",
        )
        admin.patch(f"/api/connectors/{cid}", {"mode": "read_only"})
        r = owner.post("/api/connector-operations", {"grant_id": grant_id, "kind": "grant", "target_role": role})
        check("owner plans the operation (SQL preview)", r.status_code == 201 and r.json()["status"] == "planned", r.text[:160])
        op = r.json()
        check(
            "generated SQL is the expected GRANT",
            op["statements"]
            == [f'GRANT USAGE ON SCHEMA "marts" TO "{role}"', f'GRANT SELECT ON TABLE "marts"."dim_customers" TO "{role}"'],
            str(op["statements"]),
        )
        check(
            "planner cannot approve own operation",
            owner.post(f"/api/connector-operations/{op['id']}/decision", {"approve": True}).status_code == 403,
        )
        check(
            "employee cannot approve the operation",
            emp.post(f"/api/connector-operations/{op['id']}/decision", {"approve": True}).status_code == 403,
        )
        check(
            "execution before approval refused",
            owner.post(f"/api/connector-operations/{op['id']}/execute", {"confirm": True}).status_code == 409,
        )
        check(
            "administrator approves",
            admin.post(
                f"/api/connector-operations/{op['id']}/decision", {"approve": True, "comment": "Matches the approved request."}
            ).status_code
            == 200,
        )
        check(
            "execution on a read-only connection refused",
            owner.post(f"/api/connector-operations/{op['id']}/execute", {"confirm": True}).status_code == 422,
        )
        check("admin allows changes", admin.patch(f"/api/connectors/{cid}", {"mode": "managed"}).json().get("mode") == "managed")
        check(
            "execution without confirmation refused",
            owner.post(f"/api/connector-operations/{op['id']}/execute", {"confirm": False}).status_code == 422,
        )
        r = owner.post(f"/api/connector-operations/{op['id']}/execute", {"confirm": True})
        check("owner executes; PRIVEX verifies", r.status_code == 200 and r.json()["status"] == "verified", r.text[:200])
        check(
            "PostgreSQL now grants SELECT (checked directly)",
            target_sql(f"SELECT has_table_privilege('{role}', 'marts.dim_customers', 'SELECT')") == "t",
        )
        check("and nothing more (no UPDATE)", target_sql(f"SELECT has_table_privilege('{role}', 'marts.dim_customers', 'UPDATE')") == "f")

        print("10-12. Employee view, audit trail, chain integrity")
        mine = [g for g in emp.get("/api/state").json()["assignments"] if g["id"] == grant_id]
        check("employee sees the active grant", bool(mine) and mine[0]["status"] == "active")
        actions = [e["action"] for e in admin.get("/api/audit", params={"limit": 200}).json()["events"]]
        for act in (
            "REQUEST_SUBMITTED",
            "REQUEST_APPROVED",
            "DB_OPERATION_PLANNED",
            "DB_OPERATION_APPROVED",
            "DB_OPERATION_EXECUTED",
            "DB_OPERATION_VERIFIED",
        ):
            check(f"audit has {act}", act in actions)
        v = admin.get("/api/audit/verify").json()
        check("audit hash chain verifies", v["ok"] is True, f"{v['events']} events")
        check("audit does not contain the connector secret", pw not in admin.get("/api/audit", params={"limit": 200}).text)

        print("13-14. Expiry, then revocation in PostgreSQL")
        before = admin.get("/api/state").json()["timeOffsetMs"] // 3_600_000
        r = admin.put("/api/system/demo-clock", {"offset_hours": before + 25})
        check("demo clock advanced 25 h", r.status_code == 200, r.text[:120])
        g = [x for x in admin.get("/api/state").json()["assignments"] if x["id"] == grant_id]
        check("grant expired in PRIVEX", bool(g) and g[0]["status"] == "expired", g[0]["status"] if g else "missing")
        # Phase 12: the expiry_revocation background job removes the privilege from the database by
        # itself (organisation policy auto_revoke_on_expiry) and verifies it. Wait for the next job tick.
        gone = False
        for _ in range(30):
            if target_sql(f"SELECT has_table_privilege('{role}', 'marts.dim_customers', 'SELECT')") == "f":
                gone = True
                break
            time.sleep(3)
        check("expiry revoked the privilege in PostgreSQL automatically (checked directly)", gone)
        ops = [o for o in owner.get("/api/connector-operations").json() if o.get("grantId") == grant_id and o.get("kind") == "revoke"]
        check(
            "automatic revoke recorded as a verified operation approved by policy",
            bool(ops)
            and ops[0]["status"] == "verified"
            and ops[0].get("approvedBy") == "policy:expiry"
            and ops[0].get("requestedBy") == "system",
            str(ops[0])[:200] if ops else "none",
        )
        acts = [e["action"] for e in admin.get("/api/audit", params={"limit": 100}).json()["events"]]
        check("audit has DB_AUTO_REVOKED", "DB_AUTO_REVOKED" in acts)
        # The manual path still works for the same grant (idempotent REVOKE): plan, approve, execute, verify.
        r = owner.post("/api/connector-operations", {"grant_id": grant_id, "kind": "revoke", "target_role": role})
        check("owner plans a manual revoke", r.status_code == 201, r.text[:160])
        rop = r.json()
        check(
            "administrator approves revoke",
            admin.post(f"/api/connector-operations/{rop['id']}/decision", {"approve": True}).status_code == 200,
        )
        r = owner.post(f"/api/connector-operations/{rop['id']}/execute", {"confirm": True})
        check("manual revoke executed and verified", r.status_code == 200 and r.json()["status"] == "verified", r.text[:200])
        check(
            "privilege still absent from PostgreSQL (checked directly)",
            target_sql(f"SELECT has_table_privilege('{role}', 'marts.dim_customers', 'SELECT')") == "f",
        )
        rv = owner.post(f"/api/connector-operations/{op['id']}/verify").json()
        check("drift check on the original grant now reports it absent", rv["ok"] is False)
        admin.put("/api/system/demo-clock", {"offset_hours": before})
        admin.patch(f"/api/connectors/{cid}", {"mode": "read_only"})

    print("Sessions")
    check("admin revokes the employee's sessions", admin.post(f"/api/admin/accounts/{account_id}/revoke-sessions").status_code == 204)
    check("employee session no longer works", emp.get("/api/auth/me").status_code == 401)
    check("owner signs out", owner.post("/api/auth/logout").status_code in (200, 204))
    check("signed-out session no longer works", owner.get("/api/auth/me").status_code == 401)
    v = admin.get("/api/audit/verify").json()
    check("audit chain still verifies at the end", v["ok"] is True, f"{v['events']} events")

    failed = [n for n, ok, _ in RESULTS if not ok]
    print(f"\n{len(RESULTS) - len(failed)} passed, {len(failed)} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
