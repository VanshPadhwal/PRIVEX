# PRIVEX — Demonstration Guide

This guide has three parts:
1. a **5–10 minute presentation flow** for a faculty demonstration;
2. **plain-language explanations** of the main ideas;
3. **detailed scenarios** (15–20 minutes in total) to pick from, followed by the verification log.

## Before you start
1. Start the stack with demo data, following the README quick start: `docker compose up -d db`, then `uv run alembic upgrade head`, `uv run privex seed-demo` and `uv run uvicorn app.main:app --port 8000` in `backend/`, then `npm run dev`. Open http://localhost:5173.
2. Demo sign-in passwords are generated at seed time and written to `backend/.demo-credentials` (local file, git-ignored). There is no persona switching: to show another person's view, sign out and sign in with their account. A second browser profile or private window lets you keep two people signed in side by side.
3. Sign in as **Ananya Iyer** (`ananya.iyer@veridian.example`, organisation owner). Every other demo account is an employee; data owners such as Karthik Rao decide on their own databases.
4. Useful shortcuts: **Ctrl K** global search · **Ctrl J** PRIVEX Assistant · **Esc** closes dialogs.
5. For a clean organisation, load the demo into a fresh database; `seed-demo` refuses to load into a non-empty one. **This permanently deletes everything in the current PRIVEX database, so take a backup first** (`deploy/backup.sh`):
   ```sh
   docker compose stop api web
   docker compose exec -T db dropdb -U privex privex
   docker compose exec -T db createdb -U privex privex
   docker compose up -d api web                 # migrations run on start
   docker compose exec api privex seed-demo --credentials-file /tmp/demo-credentials
   docker compose cp api:/tmp/demo-credentials backend/.demo-credentials
   ```
   With the development setup instead, run `uv run privex seed-demo` in `backend/`.

The fictional company is **Veridian Finserv**: 20 people in 5 departments, 8 databases on 5 engines, 15 roles, 10 groups, 31 grants, 10 requests and about ten open risk findings (the exact number depends on what has been remediated).

---

## Part 1 — 5–10 minute presentation flow

**Setup before the session:**
- Start the full stack with `docker compose --profile connectors up -d --build`, or use the development setup.
- Make sure the demo organisation is loaded (`privex seed-demo`) and you can open `backend/.demo-credentials` on your machine.
- Never show that file on screen.
- Use two browser windows (one normal, one private) so two people can be signed in at once.

| # | Topic | What to show or say | Time |
|---|---|---|---|
| 1 | **Introduction** | PRIVEX = *Intelligent Database Access Governance*: one place to see who can access which data, why, and for how long, and to change that safely. | 0:30 |
| 2 | **Problem** | In real organisations, database access piles up: people change teams, temporary access is never removed, shared logins exist, and nobody can say who can read the salary table. Auditors ask for proof. | 0:45 |
| 3 | **Why governance matters** | Most data breaches involve excessive or forgotten privileges. *Least privilege* (only what you need, only for as long as you need it), plus approvals and an audit trail, reduces that risk and makes it provable. | 0:30 |
| 4 | **Architecture** | Show the diagram in the README. React frontend → FastAPI backend → PostgreSQL. The browser only displays; every decision is made and checked on the server, and every change is written to a hash-chained audit log. | 1:00 |
| 5 | **Admin creates an account** | As **Ananya** (admin): People & Teams → Joiner → add a new person. Then Settings → *Sign-in accounts* → **New account**. A one-time activation link appears. There is no default password, and the link works only once. | 1:00 |
| 6 | **Employee signs in** | In the private window, open the activation link, choose a password, then sign in. The employee sees only their own data. | 0:30 |
| 7 | **Access request** | As the employee: Access Requests → New request on *analytics-warehouse*, with a justification. Point out the plain-English explanation and the impact preview. | 0:45 |
| 8 | **Owner approval** | As **Karthik** (owner of analytics-warehouse): Approvals → review → Approve. Then show that the employee cannot approve their own request: the server refuses it. | 0:45 |
| 9 | **Real PostgreSQL change** | Database Connections:<br>• **Plan change** for the new grant. The SQL is only a *preview*.<br>• Someone else approves.<br>• **Execute**, with a typed confirmation for broad changes.<br>• **Verified**: PRIVEX read the privileges back from PostgreSQL.<br>Optionally run `\dp` in psql to show it is real. | 1:30 |
| 10 | **Audit history** | Audit Logs: filter by the employee and show request → approval → grant → operation planned / approved / executed / verified. Settings → **Verify audit hash chain** → *Chain intact*. | 0:45 |
| 11 | **Security checks** | Mention:<br>• passwords hashed with Argon2id;<br>• HttpOnly session cookie;<br>• CSRF token;<br>• lockout after 5 failed sign-ins;<br>• the server refuses forged API calls (403).<br>Optionally show a 403 in the browser's network tab. | 0:45 |
| 12 | **Risk detection** | Risk Monitoring: explainable findings, for example a terminated employee who still has access, or segregation-of-duties conflicts. Remediate one and watch the finding resolve. | 0:45 |
| 13 | **Backup and recovery** | `deploy/backup.sh` makes a `pg_dump`. The documented restore was tested, and the restored audit chain verified. | 0:30 |
| 14 | **Future scope** | Connectors for MySQL, SQL Server, Oracle and MongoDB (designed, not built), SSO/MFA, email delivery, browser end-to-end tests, an independent security review. | 0:30 |

**What to say honestly if asked:**
- The demo company and its usage statistics are fictional.
- Only PostgreSQL changes are real.
- PRIVEX has automated security tests but no independent penetration test, so it is not claimed to be production-secure.

## Part 2 — Key ideas in plain words

| Idea | Plain explanation |
|---|---|
| **Frontend** | The part you see in the browser, built with React. It shows data and sends your clicks to the server, but it does not decide what you are allowed to do. |
| **Backend** | The program on the server that holds the rules. It checks who you are, what you may do, saves changes and writes the audit log. |
| **FastAPI** | The Python framework used for the backend. It turns Python functions into web endpoints (for example `POST /api/requests`) and checks the shape of every request. |
| **PostgreSQL** | The database where PRIVEX keeps everything: people, grants, requests, findings and the audit log. PRIVEX can also change permissions in *other* PostgreSQL databases through a connector. |
| **RBAC** | Role-Based Access Control. Permissions are given to roles (for example "Developer") and roles to people or groups, so access follows your job instead of being set person by person. PRIVEX shows the whole chain, *person → group → role → permission*. |
| **CSRF** | Cross-Site Request Forgery: a malicious site tries to make your browser send a request to PRIVEX using your login cookie. PRIVEX blocks it by requiring a secret token that other sites cannot read, and by checking where the request came from. |
| **Audit hash chain** | Each audit entry stores a fingerprint (SHA-256 hash) of itself plus the previous entry's fingerprint, like links in a chain. Changing or deleting an old entry breaks every later link, so tampering is detected. It shows tampering; it cannot stop someone with full database control from rewriting everything, which is why the latest fingerprint should also be stored elsewhere. |
| **Least privilege** | Give people only the access they need, at the narrowest scope (one table rather than a whole database) and for the shortest time. PRIVEX recommends narrowing access that is unused or too broad. |
| **Break-glass access** | Emergency access during an incident, for example production is down at night. On-call staff get it immediately for at most 8 hours; everyone else needs approval. Every action is logged and a review afterwards is mandatory. |
| **Database connector** | The part of PRIVEX that talks to a real database. It can test the connection, read existing permissions, and (after approval and confirmation) run GRANT or REVOKE, then read the permissions back to confirm. PostgreSQL is implemented; the other engines are designs only. |

---

## Part 3 — Detailed scenarios

## Scenario 1 — Executive overview (1 min)
**Overview.** Point out the eight KPIs (all computed from data), the access-activity chart, the risk posture donut and score, permission distribution, security alerts and quick actions. Toggle light/dark with the sun/moon icon.

## Scenario 2 — Visual permission inheritance (3 min) ★
**Active Grants → By person → Rahul Sharma.**
- The graph shows every path: **Rahul Sharma → Engineering Team → Developer → core_banking_app_rw → core_banking_readonly → effective permissions**, plus Platform On-Call and a dashed amber **direct** DELETE grant.
- Hover a node to highlight its paths. Click **core-banking-prod › public.customers**: the drawer shows the PostgreSQL statement, the plain-English explanation and all **4 paths** that grant access to that table — including broader schema grants.
- Point out the open risk banner: his direct DELETE grant has been unused for 75 days.
- **What-if:** remove *Platform On-Call* (× on the chip) to see an impact preview without changing anything.

## Scenario 3 — Database-centric view (1 min)
**Active Grants → By database → hr-payroll → dbo → salary_records.** Columns are classified (Compensation). *Users with access* lists Divya (temporary), Sanjay and Kavya (HR & Payroll → payroll_admin) and Meera (DBA). Compare with **Database Inventory → Engine permission models** to show the same grant in five native syntaxes.

## Scenario 4 — Request → approval → audit (3 min) ★
1. **Access Requests → New request.** Requesting employee *Sneha Kapoor*, database *customer-crm*, schema *crm*, table *tickets*, permission SELECT, 3 days, justification of 20+ characters.
2. Before submitting, point out the live **Permission Explainer** and **impact preview** ("give Sneha access to 1 additional table").
3. Submit → toast and new *Pending* request.
4. **Approvals** → select the request. Walk through justification, *Existing vs requested access*, *Consequences of approving* (diff, SoD check, requester risks). Approve.
5. **Active Grants → Temporary access** shows the new grant with a countdown. **Audit Logs** shows `REQUEST_SUBMITTED`, `REQUEST_APPROVED`, `ACCESS_GRANTED`.
6. Optional: sign in as the requester and try to approve your own request: the server refuses it. Sign in as Rahul Sharma (employee): the Approve button is disabled with an explanation, and a forged API call is refused with 403. Sign in as Priya Venkatesh: she can approve only payments-gateway and finance-ledger requests.

## Scenario 5 — Just-in-time expiry with time simulation (2 min) ★
**Active Grants → Temporary access** (as Ananya — only a governance administrator can move the demo clock). In *JIT lifecycle trace* pick **A27 · Rohan Gupta** (expires in under 24h — the expiry warning has already fired; warnings fire when the lesser of 24 hours or half the grant's window remains). Click **+1d** in *Time simulation*:
- the trace completes **Expiration → Audit event**;
- the grant moves to *Expired & revoked*;
- a notification appears and the top bar shows the simulated clock.
Use **Reset to real time** afterwards (expired grants stay expired).

## Scenario 6 — Explainable risk and remediation (3 min) ★
**Risk Monitoring.** Note the risk score and the nine detection rules.
1. Open **Suresh Iyengar left the company but still has database access** (Critical). Show evidence, *Why this matters* and the recommended remediation.
2. Apply **Run Leaver de-provisioning** → finding becomes *Remediated*; the risk score and dashboard KPIs drop immediately.
3. Open **Amit Patel can both create payment requests and approve payment requests** (segregation of duties) → apply **Remove from Payment Approvers**.
4. Optional: open Rohan Gupta's *unusual access* finding, add an investigation note, and mark it *Mark activity as verified*.

## Scenario 7 — Least-privilege recommendations (2 min)
**Active Grants → Least-privilege recommendations.** Each card compares current vs recommended access with reasoning, confidence and impact. Apply **Narrow Data Team's database-wide access on core-banking-prod** → the *Sensitive database exposure* finding in the Risk Monitoring is automatically remediated.

## Scenario 8 — Joiner, Mover, Leaver (3 min) ★
**People & Teams → Joiner · Mover · Leaver.**
- **Joiner:** enter a new Engineering hire; the Engineering baseline (Engineering Team) is pre-selected and the day-one access preview updates live.
- **Mover:** Neha Joshi, Finance → Data & Analytics. PRIVEX proposes removing *Finance Operations* (payments and ledger), adding the *Data Team* baseline, and shows the before/after diff and side-by-side comparison. Apply.
- **Leaver:** pick Farhan Qureshi (dormant HR account). Every effective permission is listed with how it will be removed. Revoke all.

## Scenario 9 — Access review (2 min)
**Access Reviews → Q4 2026 Production Access Certification — Engineering.** For Arjun Mehta's direct **CREATE, ALTER on core-banking-prod (entire database)** choose **Revoke**, read the impact preview, add a comment and record. The campaign completion % rises and Arjun's *excessive privileges* finding is automatically remediated.

## Scenario 10 — Break-glass access (2 min)
**Emergency Access → Activate break-glass.** Requester Meera Nair, incident `INC-4520`, database payments-gateway, schema PAYMENTS, SELECT + UPDATE, 2 hours, a reason of 20+ characters. Confirm by typing the incident reference. Show the active session, log an action, then **End now**. Complete the **post-incident review** for EMG-001 (sign in as a different administrator or data owner if you are the requester).

## Scenario 10b — Applying a grant to a real database (4 min) ★
Needs the sample target database: `docker compose --profile connectors up -d`. Set the connector role's password as described in [docs/DATABASE_ADAPTERS.md](docs/DATABASE_ADAPTERS.md#trying-it-locally).

**Installations created before 9 Dec 2026:** the sample target used to sit on PRIVEX's own Docker network. PRIVEX now refuses that as an *infrastructure* destination (`destination_blocked`), which is correct. Back it up and recreate it on the isolated `targets` network; its data volume is kept:
```powershell
docker compose --profile connectors up -d --no-deps target-pg
```

**First, approve the destination.** This is strict connector destination approval: PRIVEX connects only to hosts an owner has approved, and never on the requester's own say-so.
1. As **Ananya** (the owner), open **Administration → Users & Roles** and give **Meera Nair** the *Database administrator* role. Meera must sign in again for the role to apply.
2. Open **Administration → Connector Destinations**. The upgrade filed a pending request for `target-pg:5432` ("PRIVEX (upgrade)"). Click **Approve**.
3. `target-pg` resolves to a private address (172.29.0.20). A host-name approval alone does not cover private addresses; this is the DNS-rebinding protection. Sign in as **Meera** → **Connector Destinations** → **Request destination**: PostgreSQL, *IP address* `172.29.0.20`, port `5432`, with a justification.
4. Sign in as **Ananya** and approve Meera's request. Point out that Meera cannot approve it herself, and that every request, decision and connection attempt appears in **Audit Logs**.

**Then apply a grant:**
1. **Infrastructure → Database Connections**: the existing *analytics-warehouse* connection (`target-pg:5432`, read-only). **Test**, then **Discover** to see roles and table privileges read from the database. Click **Allow changes**.
2. **Plan change**: grant **A30** (Neha Joshi, SELECT + UPDATE on `marts`), target role `analyst_neha`. The SQL appears as a *preview*. Point out that nothing has run and that the planner cannot approve their own plan.
3. Sign in as **Karthik Rao** (owner of analytics-warehouse) → **Database Connections** → OP-1 → **Approve** → **Execute on database…**. It is schema-wide, so high risk: tick the confirmation and type `EXECUTE 1`. PRIVEX runs the statements in one transaction and reads the privileges back (**verified**).
4. Optional: as Ananya, **Revoke** the destination. The next **Test** is refused with `destination_revoked`.

## Scenario 11 — PRIVEX Assistant (1 min)
Press **Ctrl J** and ask:
- *Who can access salary_records?*
- *Which users have administrator privileges?*
- *What happens if I remove the Developer role?* (labelled as a simulated preview)
- *Explain Rahul's effective permissions*

## Scenario 12 — Evidence for auditors (1 min)
**Audit Trail:** filter by category or employee, open an event to see previous/new state and raw JSON, **Export CSV**, **Print report**. **Reports:** switch between the eight reports, filter by department/database, export CSV.

---

## Verification log

Recorded during development (Windows 11, Node 24, Chromium-based browser pane). The sections up to the motion QA describe the browser-only prototype; the full-stack QA section covers the current application.

### Automated
| Check | Result |
|---|---|
| `npm run typecheck` (strict TypeScript) | Pass |
| `npm run build` | Pass, no warnings |
| `npm run verify` — 93 business-logic and security-regression checks | **93 passed, 0 failed** |

The verification suite drives the real store actions with the same post-mutation pipeline as the UI. It covers seed integrity (counts, referential integrity, all request statuses, all nine risk types), inheritance paths, explainer output, cycle safety, Oracle grant expansion, request submit/approve/reject/cancel with audit events, expiry warning, extension, expiration after +25h, 7-day request SLA, remediation of former-employee and SoD findings, recommendations and automatic exposure resolution, Joiner/Mover/Leaver, emergency activation/revocation/review, review decisions and campaign creation, six assistant intents, all eight reports, CSV escaping, JSON persistence and unique event IDs.

### Manual (browser)
| Area | What was exercised | Result |
|---|---|---|
| Sign-in & loading screen | Persona sign-in, branded loading screen | Pass |
| Navigation | All 26 routes (including drawers and 404) on a clean load | Pass — no console errors |
| Overview | KPIs, charts, alerts, posture score | Pass |
| Inheritance graph | Rahul's full chain, click-to-explain drawer with 4 covering paths | Pass (layout and drawer correctness fixed during testing) |
| Request form | Empty-submit validation, live explainer, impact preview, submission | Pass |
| Approval | Approve REQ-1011 → temporary grant + 3 audit events | Pass |
| Risk remediation | Leaver remediation of Suresh's finding; score 62 → 52 | Pass |
| Time simulation | +1 day → A27 expired, lifecycle trace complete | Pass |
| Mover | Before/after comparison for Neha Joshi | Pass (preview only; apply covered by automated suite) |
| Access review | Revoke Arjun's DDL → grant revoked, finding auto-remediated | Pass |
| Emergency review | Post-incident review for EMG-001 | Pass |
| Assistant | Role-removal impact question | Pass |
| Recommendations | Applied "Narrow Data Team's database-wide access" → A23 narrowed to public.transactions, exposure finding remediated | Pass |
| Joiner | Onboarded Isha Banerjee (E021) with Engineering baseline; audit events recorded | Pass |
| Emergency activation | Validation errors, typed-confirmation gate, activation of EMG-002 | Pass (found and fixed an immediate expiry warning on short grants) |
| Global search | "salary" → tables, role, request | Pass |
| CSV export | Audit trail CSV captured and inspected (row count matches events) | Pass |
| Persistence | Request, remediation and clock offset survive reload | Pass |
| Themes | Light and dark | Pass |
| Responsive | 17 pages at 375 × 812 — no horizontal page overflow | Pass (grid overflow fixed during testing) |

### Phase 2 QA (17 Nov 2026)
Every workflow was re-tested through the interface from a cleared browser profile, as three personas (governance admin, data owner, employee):

| Area | Result |
|---|---|
| Sign-in, route protection, sign-out, re-sign-in | Pass |
| Request: employee-locked requester, explainer, impact preview, duplicate detection, cancel | Pass |
| Approvals: reject without comment blocked, reject, approve with shortened duration, "already covered" detection, owner-only decisions | Pass (authorisation bug fixed) |
| Temporary access: extension validation, request and approve extension (+24h), early revoke, expiry via +1 day, expired grants stay expired after clock reset | Pass |
| Joiner (validation incl. duplicate email), Mover (proposed removals, apply), Leaver (apply, dormant finding auto-resolved) | Pass |
| Risk Center: SoD, shared credentials, unused permission, exposure remediation; investigation note; risk acceptance requires justification; score 44 → 16 | Pass |
| Emergency: validation, typed confirmation, activate, log action, end early, post-incident review, self-review blocked | Pass (action auditing bug fixed) |
| Access reviews: keep, modify (with preview), revoke inherited, campaign creation with validation | Pass (stale-item bug fixed) |
| Audit trail: category/employee/date filters, event drawer, CSV, print | Pass |
| Reports: all 8 reports exported (14 CSV exports inspected in total), department/database filters, print | Pass |
| Notifications, global search with keyboard, assistant (all suggestions + unknown question + links), dashboard quick actions | Pass (assistant crash fixed) |
| Explorer table view, drawers, what-if add/remove/apply; directory suspend/reinstate; group/role panels; inventory filters and catalogue tree; table sorting | Pass |
| LocalStorage persistence across a real refresh (10 state fields compared) | Pass |
| Themes: automated WCAG contrast scan of 16 pages in light and dark | Pass after fixes (only disabled controls remain below 3:1) |
| Responsive: 27 routes at 375px and 20 at 768px | Pass after Leaver-table fix |

### Final QA and security audit (17 Nov 2026)
Re-tested from a cleared browser profile as all five personas, after an independent code-level security review.

| Area | Result |
|---|---|
| Sign-in (real clicks), sign-out, protected-route redirect, persona switching | Pass |
| Employee: own request, duplicate prevention, own cancellation; cannot cancel others, approve, remediate, add risk notes, move the clock, run JML or apply recommendations | Pass after fixes |
| Employee break-glass: self only (requester field locked), action logged and audited, self-review blocked | Pass after fix |
| Data owners (Priya, Sanjay, Vikram): decide only for owned databases; early revoke only on owned databases; emergency review only for owned databases; reviewers limited to their campaigns | Pass |
| Extension approve (+24h) and reject; early revocation; time-simulation expiry | Pass |
| Automatic expiry by the background ticker (no user action): grant planted to expire in 6 s was expired and audited within one 15 s tick | Pass |
| Stale review items closed automatically after a membership revocation | Pass |
| Live risk detection (approving production ALTER raised RSK-010 with a notification) and recommendation remediation | Pass |
| Dashboard figures cross-checked against values computed independently from state | Pass (no mismatches) |
| Search (results and empty state), table sorting (asc/desc), filters, table empty state | Pass |
| Assistant: 10 question types, unknown question, HTML payload | Pass |
| XSS probes in request fields, approvals, audit drawer and assistant | Pass (no script executed, no injected elements) |
| Error handling: unknown IDs in URLs, unknown routes, invalid JSON and malformed saved state | Pass after Reports fix |
| Layout: 29 routes incl. dialogs at 375 px and 768 px, 23 routes at 1440 px | Pass after notifications-dropdown fix |
| Contrast: 16 pages × 2 themes (~4,600 text nodes) | Pass |

### Visual QA (18 Nov 2026)
Real rendered screenshots were captured with headless Chrome (DevTools Protocol) for 20 views — login, dashboard, employee request dialog, owner approval, Access Explorer graph, Mover, emergency page and dialog, risk list and drawer, audit trail and drawer, reports, assistant, notifications with toast, profile menu, mobile navigation — at 1440, 768 and 375 px in light and dark themes (≈ 120 screenshots before and after fixes), then inspected visually and zoomed where needed.

Confirmed defects fixed: keyboard-shortcut badge wrapping; truncated persona roles on sign-in; truncated table names and half-width "Gained" column in impact previews; stray scrollbar on tab rows (white square in dark mode); graph labels overflowing their nodes; cramped Reports and Risk Center tables; uneven lifecycle-card heights; unreadable tablet breadcrumbs; card headers squeezing subtitles on phones; search placeholder cut mid-word on phones; missing logo gradient on phones (duplicate SVG id).

### Hybrid UI redesign QA (28 Nov 2026)
After the hybrid light + dark redesign (DESIGN_DECISIONS D11, D15, D16), headless Chrome captured 30 views (every module, the key dialogs and drawers, notifications, the profile and appearance menus, the collapsed sidebar and the mobile drawer) in each theme mode (hybrid, light, dark) at 1440, 768 and 375 px: 270 screenshots, reviewed as contact sheets and at full size.

| Check | Result |
|---|---|
| Automated layout scan on every capture (page or main overflow, dialogs off-screen) | Pass (no issues) |
| Theme mode applied and persisted (`data-theme` checked on every capture) | Pass |
| Dashboard security-overview tiles cramped at 375 px | Fixed |
| Risk Center rule chart hid every other label | Fixed |
| "At risk" status text too pale in light mode | Fixed |
| Inheritance graph kept light node fills in dark mode | Fixed |
| Help scenario list cramped at 375 px | Fixed |
| Database hosts wrapping mid-name in the inventory table | Fixed (truncated, full host on hover) |
| Typecheck, production build, `npm run verify` (93 checks) | Pass |

Animations were checked as end states only; the screenshots show the settled state, not the motion itself.

### Motion system QA (30 Nov 2026)
A scripted headless-Chrome run (real key events through the DevTools Protocol) against both the dev server and the production build:

| Check | Result |
|---|---|
| All 16 routes lazy-load and render (no crash, no stuck skeleton); SPA navigation lands fully visible | Pass |
| Count-up KPIs end on the exact values, also after a data update | Pass |
| Toast timer bar, auto-dismiss, pause on hover | Pass |
| Dialog: focus inside on open, accessible name, Tab / Shift+Tab trapped, Escape closes, focus returns to opener | Pass |
| Empty request form: announced errors, fields marked invalid | Pass |
| Reject needs a reason; approve needs a confirmation dialog; approved request leaves the queue with a toast | Pass |
| Appearance menu Dark → Light → Hybrid, persisted and kept after reload | Pass |
| Profile menu exit animation completes and removes the menu | Pass |
| Sidebar group collapse persists, the current page's group stays open, collapse to 68 px / expand to 248 px | Pass |
| Phone: drawer opens and closes without horizontal overflow; detail drawer settles on-screen and takes focus | Pass |
| Reduced motion: values shown immediately, transitions ~0 ms, dialogs still open | Pass |
| Console errors and uncaught exceptions | None |

Layout regression screenshots of 30 views (hybrid 1440 and 375 px, dark 768 px, light 1440 px) against the production build: no overflow or off-screen dialogs. Typecheck, production build and `npm run verify` (93 checks) pass.

Not covered: animations were verified by state and end-frame screenshots, not by recording frame rates; Firefox and Safari (no View Transitions in some versions, so theme changes use the colour-transition fallback) were not tested.

### Full-stack QA (30 Nov – 1 Dec 2026)
Against the FastAPI backend and PostgreSQL 16, with seeded demo accounts, in the browser pane:

| Area | What was exercised | Result |
|---|---|---|
| Sign-in / sign-out | Real email and password for admin, data owner and employee; sign-out clears the session cookie and toasts; LocalStorage holds only theme and sidebar | Pass |
| Session idle timeout | Returning after more than 30 minutes idle lands on the sign-in page | Pass |
| All pages | 14 routes as admin and as employee, no console errors or error boundaries | Pass |
| Server-side authorisation | As employee: admin endpoints → 403; missing CSRF → 403; request on behalf of someone else (forced in the disabled field) → refused "only for yourself" | Pass |
| Request → owner approval | Employee submits REQ-1011; data owner approves in Approvals; grant recorded and audited | Pass |
| Connector lifecycle | Add (read-only) → test → discover → allow changes → plan (SQL preview, planner cannot approve) → owner approves → typed confirmation → executed and verified; target catalogue cross-checked; drift detected after an out-of-band revoke | Pass |
| Account administration | Accounts list; disable and re-enable an account; self-changes blocked | Pass |
| Risk scan, audit chain | Scan from Risk Center; Settings → Verify audit hash chain: intact | Pass |
| Backup / restore | `pg_dump` → restore into a scratch database → `verify-audit` OK; append-only trigger present | Pass |

### Docker deployment verification (1 Dec 2026)
Full stack via `docker compose --profile connectors up -d --build` (nginx on :8080, API as the least-privileged `privex_app` role):

| Area | Result |
|---|---|
| Startup | Migrations at head; `privex_app` created and granted on 41 tables; log "runtime database role is least-privileged"; all six background jobs succeed under that role |
| Routing and health | SPA, deep links and `/api/*` through nginx; `/api/health/ready` → `ok` |
| Security headers | Present on pages, assets, 404s, API errors and nginx-generated 413s |
| Size limit | 2 MB via nginx → 413 JSON; 1.5 MB directly to the API → 413 JSON |
| CORS / CSRF / origin | Foreign-origin preflight refused (no CORS headers); forged or missing CSRF token → 403; foreign `Origin` → 403 |
| IP handling | A forged `X-Forwarded-For: 203.0.113.77` is ignored through nginx and directly; the real peer is recorded |
| Database outage | `db` stopped: `/health/ready` 503 in about 8 s, API calls `503 database_unavailable` with `Retry-After`, SPA still served; automatic recovery after restart |
| UI, all 16 routes (admin) | Load with no console errors; dashboard KPIs match `/api/state`; no horizontal overflow at 375 px on Connectors, Settings, Overview, Approvals |
| UI workflow (real clicks) | Admin creates an account → activation link → employee sets password and signs in → request REQ-1018 → owner approves (A36) → owner plans OP-8 → admin approves and allows changes → execute with confirmation → **verified**; `\dp` shows `analyst_isha=r/privex_connector`. Admin revokes A36 → plans revoke OP-9 → owner approves and executes → verified; privilege absent in PostgreSQL. `verify-audit`: OK |
| Scripted workflow (`scripts/e2e_deployed.py`) | **62 / 62 checks passed** (account creation, activation, request, negative checks, owner approval, self-approval refusal, plan/approve/execute/verify, direct PostgreSQL checks, audit events, chain integrity, expiry via demo clock, revoke, drift, session revocation, logout) |
| Backup / restore | `deploy/backup.sh` → restore into a scratch database with `--no-privileges` → `verify-audit` OK (173 events) |

**Defects found and fixed during this verification:**
- every browser write through nginx on :8080 failed (`bad_origin`), because the Host header lost its port;
- the API ran as a PostgreSQL superuser;
- nginx's 413 page was HTML without security headers;
- a database outage returned 500;
- a connection's host couldn't be edited;
- the access-review page used a hard-coded admin ID;
- the revoke dialog overstated its effect.

**Demo data note:** each run of the end-to-end script adds a joiner ("E2E Analyst …"), a request and connector operations to the demo database; it never deletes anything. Reload the demo organisation into a fresh database before a presentation if you want a clean directory.

### Not manually exercised in the browser
The browser print dialogs were triggered but their output was not inspected (print layout was not visually verified). Screenshots could not be used for visual review while the browser pane was hidden, so layout was verified by measurement (overflow and contrast scans) rather than by eye.
