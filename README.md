# PRIVEX

**Intelligent Database Access Governance**
*Secure access. Smarter permissions. Complete visibility.*

PRIVEX helps organisations understand, control, monitor and govern access to their databases through permission visibility, approval workflows, least-privilege recommendations, temporary access management, risk detection and auditing.

> **Academic prototype.** PRIVEX runs entirely in the browser against a fictional organisation (Veridian Finserv) with realistic mock data. It **never connects to or modifies a real database**. Engine-native SQL is shown for illustration only and is never executed. See [What is simulated](#what-is-simulated).

---

## Quick start

Requirements: Node.js 18+ (tested on Node 24) and npm.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173, choose a persona on the sign-in screen, and continue with the simulated SSO.

| Command | Purpose |
|---|---|
| `npm run dev` | Start the Vite development server on port 5173 |
| `npm run build` | Type-check (`tsc -b`) and build the production bundle into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | TypeScript type-check only |
| `npm run verify` | Run the headless verification suite (93 business-logic and security-regression checks) |

To restore the original demo data at any time: **Settings → Reset demo data**.

---

## Features

### Core governance modules
| Module | What it does |
|---|---|
| **Overview** | Executive dashboard: employees, assets, active permissions, pending requests, temporary grants, expiring access, high-risk findings, overprivileged accounts; access-activity, risk-distribution and permission-distribution charts; alerts, pending approvals, expiring access, recent events, quick actions. All figures are computed from state. |
| **Access Explorer** | Person-centric and database-centric effective access, the **visual permission inheritance graph**, a what-if simulator for group/role changes, and least-privilege recommendations. |
| **People & Teams** | Directory, profiles, departments, groups, roles (with nesting), and the **Joiner / Mover / Leaver** workflows with before/after access comparison. |
| **Database Inventory** | 8 assets across PostgreSQL, MySQL, SQL Server, Oracle and MongoDB; Database → Schema → Table → Column exploration; privilege mapping to each engine's native concepts. |
| **Access Requests** | Self-service requests with validation, plain-English explanation, existing-vs-requested comparison and impact preview. Statuses: Pending, Approved, Rejected, Expired, Cancelled. |
| **Approvals** | Decision support: justification, requested permissions explained, existing vs requested access, consequences (impact preview, SoD conflicts, requester risks), duration override, comments, self-approval prevention, extension requests. |
| **Temporary Access** | Just-in-time grants with lifecycle trace (Request → Approval → Activation → Expiry warning → Expiration → Audit event), extensions, revocation and a **time simulation control**. |
| **Risk Center** | Nine explainable detection rules, findings with ID / severity / resource / description / evidence / explanation / remediation / status, investigation notes, one-click remediation and live risk metrics. |
| **Access Reviews** | Certification campaigns with reviewer, deadline, completion %, and Keep / Revoke / Modify decisions applied immediately. |
| **Emergency Access** | Break-glass activation without approval (incident reference, reason, expiry ≤ 8h), action log, early revocation and a mandatory post-incident review. |
| **Audit Trail** | Append-only log of every change, with filters, event inspection, CSV export and a printable report. |
| **Reports** | Eight reports (Effective Access, User Permission, Database Exposure, Privileged Account, Temporary Access, Expired Permission, Access Review, Security Risk) with filters, CSV export and print. |

### PRIVEX intelligence (deterministic, local)
- **Permission Explainer** — e.g. `GRANT SELECT, UPDATE ON public.customers` → *"This user can view customer records and modify existing entries. They cannot delete records or create or change tables."*
- **Access Impact Preview** — table-level before/after diff for any grant, revocation, membership change, transfer or review decision.
- **Least-Privilege Recommendations** — downgrade unused write access, remove redundant direct grants, narrow database-wide grants, convert standing DDL to just-in-time.
- **Access Comparison** — existing vs requested, before vs after transfer, current vs recommended.
- **PRIVEX Assistant** (Ctrl J) — answers questions such as *"Who can access salary_records?"* or *"What happens if I remove the Developer role?"* from local data. No API key or external AI service.

### Platform
Hybrid (dark navigation, light workspace), light and dark theme modes · collapsible sidebar · global search (Ctrl K) · notifications · persona switching with role-based permissions (governance admin, data owner, employee) · LocalStorage persistence · toasts, modals, confirmations, empty states · responsive down to 375px phones · error boundary per page.

---

## Technology stack
React 18 · TypeScript 5 (strict) · Vite 5 · Tailwind CSS 3 · React Router 6 · Recharts 2 · Lucide React · Motion · date-fns 4 · LocalStorage.

No backend and no external API. Motion is used only for interface transitions.

---

## Project structure

```
PRIVEX/
├── index.html                 Browser title, favicon, theme bootstrap
├── public/favicon.svg         Brand mark
├── scripts/verify.ts          Headless verification suite (npm run verify)
├── src/
│   ├── App.tsx                Routes
│   ├── main.tsx               Providers + branded loading screen
│   ├── types/                 Strongly-typed domain model
│   ├── data/mock/             Organisation, databases, seed builder
│   ├── services/              Business logic (no React)
│   │   ├── permissions.ts       Effective-access engine, coverage, diffs
│   │   ├── explainer.ts         Permission Explainer
│   │   ├── engines.ts           Engine adapters (native syntax/concepts)
│   │   ├── impact.ts            Grant impact previews
│   │   ├── risk.ts              Detection rules + reconciliation
│   │   ├── remediation.ts       Remediation playbooks
│   │   ├── recommendations.ts   Least-privilege recommendations
│   │   ├── assistant.ts         PRIVEX Assistant
│   │   ├── reports.ts           Report builders
│   │   └── search.ts            Global search
│   ├── context/               AppStore (state + actions), UI context (theme mode, sidebar, toasts)
│   ├── hooks/                 useMetrics, useLookup
│   ├── components/
│   │   ├── layout/              Shell, sidebar, top bar, assistant, logo
│   │   ├── common/              UI kit, badges, explainer, diff view, error boundary
│   │   ├── charts/              Permission inheritance graph
│   │   ├── tables/              Sortable, paginated DataTable
│   │   └── dialogs/             Modal, Drawer, ConfirmDialog
│   ├── pages/                 One folder per module
│   ├── styles/                Tailwind layers and print styles
│   └── utils/                 Time, formatting, CSV
├── README.md · REQUIREMENTS.md · SYSTEM_DESIGN.md · DESIGN_DECISIONS.md · DEMO_GUIDE.md
```

---

## Sample organisation

| Entity | Count | Notes |
|---|---|---|
| Employees | 20 | Includes a terminated employee who still has access, a dormant account, a shared login and an unusual-activity user |
| Departments | 5 | Engineering, Data & Analytics, Finance, Human Resources, Customer Operations |
| Database engines | 5 | PostgreSQL, MySQL, SQL Server, Oracle, MongoDB |
| Database assets | 8 | Production, analytics and development, with schemas, tables, columns and data classifications |
| Roles | 15 | Business, database and administrative roles; nested up to three levels |
| Groups | 10 | Department teams that receive roles |
| Permission assignments | 31 | Role, group and direct grants, including temporary and an expired break-glass grant |
| Access requests | 10 | Every status represented |
| Risk findings | 9 | One per detection rule, raised by running the detection engine over the seed |
| Audit events | 15 seeded | Plus one per risk detection and every action taken in the app |

---

## What is simulated

| Area | Real in PRIVEX | Simulated |
|---|---|---|
| Effective access, inheritance, diffs, risk rules, recommendations | ✔ Computed from the data model | — |
| Grants, revocations, expirations, transfers, remediations | ✔ Change PRIVEX state and the audit trail | Not applied to any database |
| Engine SQL (GRANT / REVOKE / MongoDB roles) | ✔ Generated per engine | Never executed |
| Authentication | — | Persona picker + simulated SSO; no passwords |
| Usage data (last used, query counts, sessions, off-hours activity) | — | Deterministic mock data |
| Notifications | ✔ In-app | No email or chat delivery |
| Time | ✔ Real date arithmetic | Demo clock can be advanced |
| PRIVEX Assistant | ✔ Deterministic keyword intents over the same engine | Not a language model |

---

## Testing summary
- `npm run typecheck` — passes with strict TypeScript.
- `npm run build` — production build succeeds with no warnings.
- `npm run verify` — **93 / 93 checks pass**, covering seed integrity, inheritance, explainer output, request/approval/rejection/cancellation, expiry warnings and expiration under simulated time, SLA expiry, risk remediation and auto-resolution, recommendations, Joiner/Mover/Leaver, emergency access and review, access reviews, assistant intents, all eight reports, CSV escaping, JSON persistence, and authorisation rules (employees cannot approve, remediate or change memberships; data owners approve only their databases; nobody approves their own request).
- Manual browser testing of the main flows, all 26 routes, light/dark themes and 375px mobile layout is recorded in [DEMO_GUIDE.md](DEMO_GUIDE.md#verification-log).

## Demo personas and permissions

There are no passwords. The sign-in screen offers four personas; a fifth (Vikram Desai) and any other active employee can be selected from the profile menu or **Settings**.

| Persona | Role in PRIVEX | Can |
|---|---|---|
| Ananya Iyer | Governance administrator | Everything: approve/reject any request (except her own), remediate risks, Joiner/Mover/Leaver, membership changes, recommendations, review campaigns, act on behalf of others, move the demo clock |
| Priya Venkatesh | Data owner — payments-gateway, finance-ledger | Approve/reject requests and extensions, revoke grants and review break-glass sessions for **her** databases |
| Sanjay Kulkarni | Data owner — hr-payroll; reviewer of the HR campaign | Same as above for hr-payroll; certify his assigned review campaign |
| Vikram Desai | Data owner — core-banking-prod, product-events, qa-sandbox; reviewer of the Engineering campaign | Same as above for his databases and campaign |
| Rahul Sharma | Employee | Request access for himself, cancel his own requests, request extensions for / relinquish his own grants, activate break-glass **for himself**; everything else is read-only |

Nobody can approve their own request or review their own break-glass session.

## Security model and limitations

PRIVEX is a **client-side demonstration**. Its permission rules are real in the sense that every rule is enforced twice — the UI disables the control and explains why, and the store action refuses the change — but **nothing is enforced by a server**:

- **Authentication is simulated.** Anyone with the page can pick any persona, including the governance administrator. The session flag is a LocalStorage value.
- **All state lives in the browser's LocalStorage.** A user with developer tools can edit grants, findings or the audit trail directly. The audit trail is append-only in the application, but it is not cryptographically protected (no hash chain or signatures).
- **Authorisation checks run in the browser** and can be bypassed by modifying the JavaScript.
- **No real database is touched.** SQL shown is illustrative and never executed.
- Mitigations that *are* implemented: React output escaping (no `innerHTML`/`eval` in the code base; XSS payloads in requests and the assistant were tested and render as text), CSV formula-injection neutralisation in every export, input length limits, store-level validation of requests and break-glass activations, and fallback to seed data when saved state is corrupt or malformed.

A production deployment would need a backend that owns identity (SSO/OIDC), authorisation, the data model and a tamper-evident audit log, with the browser acting only as a client.

## Known limitations
See [DESIGN_DECISIONS.md](DESIGN_DECISIONS.md#limitations) and the security section above.
