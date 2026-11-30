# PRIVEX — Demonstration Guide

A 15–20 minute script for an academic demonstration of **PRIVEX — Intelligent Database Access Governance**. Each scenario lists where to go, what to do and what to point out.

## Before you start
1. `npm install` then `npm run dev`, and open http://localhost:5173.
2. If you have used PRIVEX before, go to **Settings → Reset demo data** for a clean organisation.
3. Sign in as **Ananya Iyer** (governance administrator).
4. Useful shortcuts: **Ctrl K** global search · **Ctrl J** PRIVEX Assistant · **Esc** closes dialogs.

The fictional company is **Veridian Finserv**: 20 people in 5 departments, 8 databases on 5 engines, 15 roles, 10 groups, 31 grants, 10 requests and 9 open risk findings.

---

## Scenario 1 — Executive overview (1 min)
**Overview.** Point out the eight KPIs (all computed from data), the access-activity chart, the risk posture donut and score, permission distribution, security alerts and quick actions. Toggle light/dark with the sun/moon icon.

## Scenario 2 — Visual permission inheritance (3 min) ★
**Access Explorer → By person → Rahul Sharma.**
- The graph shows every path: **Rahul Sharma → Engineering Team → Developer → core_banking_app_rw → core_banking_readonly → effective permissions**, plus Platform On-Call and a dashed amber **direct** DELETE grant.
- Hover a node to highlight its paths. Click **core-banking-prod › public.customers**: the drawer shows the PostgreSQL statement, the plain-English explanation and all **4 paths** that grant access to that table — including broader schema grants.
- Point out the open risk banner: his direct DELETE grant has been unused for 75 days.
- **What-if:** remove *Platform On-Call* (× on the chip) to see an impact preview without changing anything.

## Scenario 3 — Database-centric view (1 min)
**Access Explorer → By database → hr-payroll → dbo → salary_records.** Columns are classified (Compensation). *Users with access* lists Divya (temporary), Sanjay and Kavya (HR & Payroll → payroll_admin) and Meera (DBA). Compare with **Database Inventory → Engine permission models** to show the same grant in five native syntaxes.

## Scenario 4 — Request → approval → audit (3 min) ★
1. **Access Requests → New request.** Requesting employee *Sneha Kapoor*, database *customer-crm*, schema *crm*, table *tickets*, permission SELECT, 3 days, justification of 20+ characters.
2. Before submitting, point out the live **Permission Explainer** and **impact preview** ("give Sneha access to 1 additional table").
3. Submit → toast and new *Pending* request.
4. **Approvals** → select the request. Walk through justification, *Existing vs requested access*, *Consequences of approving* (diff, SoD check, requester risks). Approve.
5. **Temporary Access** shows the new grant with a countdown. **Audit Trail** shows `REQUEST_SUBMITTED`, `REQUEST_APPROVED`, `ACCESS_GRANTED`.
6. Optional: switch persona (profile menu) to the requester and try to approve your own request — it is blocked. Switch to Rahul Sharma (employee) and the Approve button is disabled with an explanation; switch to Priya Venkatesh and she can approve only payments-gateway and finance-ledger requests.

## Scenario 5 — Just-in-time expiry with time simulation (2 min) ★
**Temporary Access** (as Ananya — only a governance administrator can move the demo clock). In *JIT lifecycle trace* pick **A27 · Rohan Gupta** (expires in under 24h — the expiry warning has already fired; warnings fire when the lesser of 24 hours or half the grant's window remains). Click **+1d** in *Time simulation*:
- the trace completes **Expiration → Audit event**;
- the grant moves to *Expired & revoked*;
- a notification appears and the top bar shows the simulated clock.
Use **Reset to real time** afterwards (expired grants stay expired).

## Scenario 6 — Explainable risk and remediation (3 min) ★
**Risk Center.** Note the risk score and the nine detection rules.
1. Open **Suresh Iyengar left the company but still has database access** (Critical). Show evidence, *Why this matters* and the recommended remediation.
2. Apply **Run Leaver de-provisioning** → finding becomes *Remediated*; the risk score and dashboard KPIs drop immediately.
3. Open **Amit Patel can both create payment requests and approve payment requests** (segregation of duties) → apply **Remove from Payment Approvers**.
4. Optional: open Rohan Gupta's *unusual access* finding, add an investigation note, and mark it *Mark activity as verified*.

## Scenario 7 — Least-privilege recommendations (2 min)
**Access Explorer → Least-privilege recommendations.** Each card compares current vs recommended access with reasoning, confidence and impact. Apply **Narrow Data Team's database-wide access on core-banking-prod** → the *Sensitive database exposure* finding in the Risk Center is automatically remediated.

## Scenario 8 — Joiner, Mover, Leaver (3 min) ★
**People & Teams → Joiner · Mover · Leaver.**
- **Joiner:** enter a new Engineering hire; the Engineering baseline (Engineering Team) is pre-selected and the day-one access preview updates live.
- **Mover:** Neha Joshi, Finance → Data & Analytics. PRIVEX proposes removing *Finance Operations* (payments and ledger), adding the *Data Team* baseline, and shows the before/after diff and side-by-side comparison. Apply.
- **Leaver:** pick Farhan Qureshi (dormant HR account). Every effective permission is listed with how it will be removed. Revoke all.

## Scenario 9 — Access review (2 min)
**Access Reviews → Q4 2026 Production Access Certification — Engineering.** For Arjun Mehta's direct **CREATE, ALTER on core-banking-prod (entire database)** choose **Revoke**, read the impact preview, add a comment and record. The campaign completion % rises and Arjun's *excessive privileges* finding is automatically remediated.

## Scenario 10 — Break-glass access (2 min)
**Emergency Access → Activate break-glass.** Requester Meera Nair, incident `INC-4520`, database payments-gateway, schema PAYMENTS, SELECT + UPDATE, 2 hours, a reason of 20+ characters. Confirm by typing the incident reference. Show the active session, log an action, then **End now**. Complete the **post-incident review** for EMG-001 (switch persona if you are the requester).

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

Recorded during development on 17 Nov 2026 (Windows 11, Node 24, Chromium-based browser pane).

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

### Not manually exercised in the browser
The browser print dialogs were triggered but their output was not inspected (print layout was not visually verified). Screenshots could not be used for visual review while the browser pane was hidden, so layout was verified by measurement (overflow and contrast scans) rather than by eye.
