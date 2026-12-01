# PRIVEX — System Design

## 1. Architecture overview

> **Current architecture.** PRIVEX is now full-stack. The FastAPI backend owns identity, authorisation, persistence (PostgreSQL), the hash-chained audit trail, background jobs and connectors; see [docs/BACKEND_ARCHITECTURE.md](docs/BACKEND_ARCHITECTURE.md). The browser loads a scoped snapshot from `GET /api/state` and sends every change to the API.
>
> The client-side store and services described below are the original prototype design. They remain in the code for presentation logic (explainer, impact previews, reports) and for the `npm run verify` suite. The authoritative rules are their Python ports on the server, kept in parity by tests. The permission model, workflows and risk rules in sections 2–5 are unchanged and apply to both.

Original prototype architecture:

```
┌──────────────────────────── Browser ────────────────────────────┐
│  Pages (React)  ──reads──►  useStore() / useMetrics()            │
│      │                         ▲                                 │
│      └──calls──► actions ──────┘                                 │
│                    │                                             │
│                    ▼                                             │
│  AppStore.mutate(fn):                                            │
│    1. structuredClone(state)                                     │
│    2. fn(draft)            ← business change + audit events      │
│    3. finalize(draft)      ← processTime + reconcileFindings     │
│    4. setState + LocalStorage                                    │
│                                                                  │
│  services/ (pure TypeScript, no React)                           │
│    permissions · explainer · engines · impact · risk ·           │
│    remediation · recommendations · assistant · reports · search  │
└──────────────────────────────────────────────────────────────────┘
```

**Layers**
| Layer | Location | Responsibility |
|---|---|---|
| Domain model | `src/types` | Every entity typed (Employee, Role, Group, PermissionAssignment, DatabaseAsset, AccessRequest, RiskFinding, ReviewCampaign, EmergencyAccess, AuditEvent …) |
| Data | `src/data/mock` | Fictional organisation and catalogue; `createSeedState()` builds a consistent state with dates relative to "now" |
| Services | `src/services` | Pure functions: no React, reusable from the UI, the assistant and the verification suite |
| State | `src/context/AppStore.tsx` | Single store, all mutations, audit logging, time processing, risk reconciliation, persistence |
| UI | `src/components`, `src/pages` | Presentation and interaction only |

## 2. Data model

```
Department 1─* Employee *─* Group *─* Role *─* Role (parentRoleIds = nesting)
                   │                    │
                   │ direct roles       │
                   └────────────*───────┘
PermissionAssignment: principal (employee | group | role) + Scope + Privilege[]
Scope: databaseId [+ schema [+ table]]
DatabaseAsset 1─* Schema 1─* Table 1─* Column (dataClass: PII | Financial | Compensation …)
AccessRequest ──approval──► PermissionAssignment (requestId)
EmergencyAccess ──activation──► PermissionAssignment (source = emergency)
ReviewCampaign 1─* ReviewItem ──decision──► revoke / modify assignment or membership
RiskFinding (key = type + subject) ──remediation──► state change
AuditEvent (append-only)
```

Key fields:
- **PermissionAssignment** — `status` (active / revoked / expired), `isTemporary`, `expiresAt`, `extensions[]`, `lastUsedAt`, `usageCount30d`, `source` (baseline, manual, request, emergency, joiner, migration).
- **Privileges** — `SELECT, INSERT, UPDATE, DELETE, EXECUTE, CREATE, ALTER, DROP, ADMIN`. `ADMIN` implies all others.
- **Employee.activity** — last login, logins, off-hours sessions, rows read, failed logins (mock telemetry used by risk rules).

## 3. Permission inheritance and effective access

Implemented in `services/permissions.ts → computeEffective(subject, graph, now)`.

For a person **P**:
1. **Direct grants**: active assignments where `principal = employee:P` → path `[P]`.
2. **Direct roles**: for each `roleId` in `P.roleIds`, expand the role.
3. **Groups**: for each group `G` in `P.groupIds` → group-level assignments (path `[P, G]`) and each role in `G.roleIds`, expanded with path prefix `[P, G]`.

`expandRole(R, path)` emits all active assignments of `R` with path `[...path, R]`, then recurses into every `R.parentRoleIds`. A per-branch visited set makes the expansion **cycle-safe**.

Each result is an `EffectiveEntry` that keeps the **full path**, so the UI can show, for example:

```
Rahul Sharma → Engineering Team → Developer → core_banking_app_rw → core_banking_readonly
            → SELECT on core-banking-prod › public.*
```

Supporting functions:
| Function | Purpose |
|---|---|
| `isAssignmentActive(a, now)` | Status active and not past `expiresAt` (evaluated with the simulated clock) |
| `covers(grant, target)` | A grant on `db` covers every schema; on `db.schema` covers every table in it |
| `aggregate(entries)` | Merge entries targeting the same scope; flags direct/inherited; earliest expiry |
| `privilegesOn(entries, target)` | Effective privileges on an object, including broader covering grants |
| `expandToTables(entries, dbs)` | Project grants onto concrete tables via the catalogue |
| `diffAccess(before, after, dbs)` | Table-level diff: new tables, elevated, removed, reduced, sensitive gained/lost |
| `whoCanAccess(state, target)` | Every identity whose effective access overlaps the target |
| `withMemberships`, `graphWithAssignments` | Build hypothetical subjects/graphs for previews (no mutation) |

The same engine powers the Explorer, approvals, impact previews, JML, reviews, risk rules, recommendations, reports and the assistant — there is **no second implementation** of permission logic.

## 4. Engine normalisation (`services/engines.ts`)

PRIVEX stores one normalised model (`Scope × Privilege`) and maps it back to each engine:

| Engine | Hierarchy | Example output |
|---|---|---|
| PostgreSQL | Database → Schema → Table → Column | `GRANT SELECT, UPDATE ON public.customers TO rahul_sharma;` |
| MySQL | Server → Database → Table → Column | `GRANT SELECT ON crm.tickets TO 'sneha_kapoor'@'%';` |
| SQL Server | Database → Schema → Object → Column | `GRANT SELECT ON OBJECT::dbo.salary_records TO [divya_menon];` / `ALTER ROLE db_owner ADD MEMBER …` |
| Oracle | PDB → Schema → Table → Column | Schema grants expanded per table (19c has no schema-level object grants); `GRANT DBA TO …` |
| MongoDB | Cluster → Database → Collection → Field | Built-in roles (`read`, `readWrite`, `dbAdmin`, `dbOwner`) or a custom role with `find/insert/update/remove` actions |

## 5. Workflows

### 5.1 Request → approval → grant
`submitRequest` → Pending (+ `REQUEST_SUBMITTED`, notification) → `decideRequest(approve)` → `REQUEST_APPROVED`, new `PermissionAssignment` (temporary if a duration is set) → `ACCESS_GRANTED`. Rejections require a comment. Self-approval is blocked in the UI. Pending requests expire after a 7-day SLA (`REQUEST_EXPIRED`).

### 5.2 Temporary access lifecycle
`processTime()` runs inside every mutation and on a 15-second ticker:
- grant within min(24h, half its window) of expiry and not yet warned → `EXPIRY_WARNING` + notification (so a 2-hour break-glass grant is warned at 1 hour left, not at activation);
- grant past expiry → status `expired`, `ACCESS_EXPIRED` (or `EMERGENCY_EXPIRED`) + notification;
- emergency grants that expire mark the session *Expired* and require a review.

The **time simulation** stores `timeOffsetMs`; "now" everywhere is `Date.now() + offset`, so expiry uses real date arithmetic.

### 5.3 Joiner / Mover / Leaver
- **Joiner**: department `baselineGroupIds` pre-selected; preview = diff from no access; creates employee and memberships (`EMPLOYEE_ONBOARDED`, `MEMBERSHIP_ADDED`).
- **Mover**: proposes removing groups owned by other departments, adding the new baseline, and revoking direct grants on databases the new department does not own; before/after diff; applies (`EMPLOYEE_TRANSFERRED` + membership/revocation events).
- **Leaver**: lists every effective permission and how it will be removed; removes all memberships, revokes direct grants, ends emergency sessions, sets status `terminated` (`EMPLOYEE_DEACTIVATED`).

### 5.4 Risk detection and reconciliation (`services/risk.ts`)
`detectRisks(state, now)` evaluates nine rules and returns detections keyed by `type:subject`. `reconcileFindings` (run after every mutation):
- new key → finding created as **Open** (`RISK_DETECTED`, notification);
- open finding no longer detected → **Remediated** automatically (`RISK_REMEDIATED`);
- remediated finding detected again → **reopened**;
- *Risk Accepted* and *False Positive* are left untouched.

This makes remediation measurable: fixing access anywhere in PRIVEX (review, recommendation, JML, Risk Center) closes the matching finding and updates every metric.

| Rule | Trigger |
|---|---|
| Former employee | `status = terminated` and any effective access |
| Dormant account | active, last login ≥ 90 days, has access |
| Shared credentials | `accountType = shared` |
| Unusual access | ≥ 12 off-hours sessions or ≥ 2M rows read in 30 days |
| Excessive privilege | Production CREATE/ALTER/DROP/ADMIN held by a non-DBA |
| Conflicting permissions | Holds both sides of a segregation-of-duties rule (DBAs exempt — governed via privileged-account controls) |
| Unused permission | Direct, non-temporary grant idle ≥ 60 days |
| Long-running temporary | Temporary window > 30 days or ≥ 2 approved extensions |
| Sensitive exposure | Database-wide group grant on a *Restricted* database |

Remediation options per type live in `services/remediation.ts` as data (`kind` + payload); the store executes them.

### 5.5 Access reviews
Campaigns snapshot effective permissions into review items. *Keep* certifies; *Revoke* revokes a direct grant or removes the membership providing inherited access; *Modify* narrows a direct grant or replaces an inherited path with a narrower direct grant. Decisions are previewed and audited; when a revocation removes a membership, other pending items that depended on it are closed automatically with an explanatory comment; campaigns complete at 100%.

### 5.6 Emergency (break-glass) access
Activation requires requester, `INC-` reference, reason (≥ 20 chars), privileges and expiry (≤ 8h) and typed confirmation. A temporary assignment with `source = emergency` is created immediately; actions logged during the session are written both to the session and to the audit trail (`EMERGENCY_ACTION_LOGGED`); the session ends by expiry or early revocation; a post-incident review (outcome + notes) is mandatory and cannot be done by the requester.

## 6. Authorisation model (server: `backend/app/services/authz.py`; client hints: `services/authz.ts`)
| Persona type | Can do |
|---|---|
| Governance administrator (Ananya Iyer) | Everything, including remediation, Joiner/Mover/Leaver, membership changes, recommendations, review campaigns |
| Data owner (e.g. Priya Venkatesh for payments-gateway and finance-ledger) | Approve/reject requests and extensions, revoke grants and review break-glass sessions **for databases they own**; certify reviews assigned to them |
| Any employee | Request access **for themselves**, cancel own requests, request extensions for and relinquish own grants, activate break-glass **for themselves** (admins may act on behalf of others). Investigation notes, the demo clock and all remediation are admin-only |

Nobody can approve their own request or review their own break-glass session. The **server** enforces these rules for every request, from the signed-in session. Self-approval is also blocked by database CHECK constraints, and concurrent decisions use row locks. The UI only disables controls and explains why; `services/authz.ts` is presentation hints and is never trusted. The full matrix is in [docs/AUTHORIZATION_MATRIX.md](docs/AUTHORIZATION_MATRIX.md). Personas are separate sign-in accounts; there is no persona switching.

## 7. Audit model
Every mutation writes `AuditEvent { id, timestamp, actorId, action, employeeId?, resource, databaseId?, previousState, newState, details }` on the server, in the same transaction as the change. Events are append-only: a database trigger rejects UPDATE, DELETE and TRUNCATE. They are hash-chained (each hash covers the previous one), and `privex verify-audit` or Settings → *Verify audit hash chain* recomputes the chain. The Audit Trail page groups actions into categories for filtering and exports CSV / print. Limits: [docs/BACKUP_RECOVERY.md](docs/BACKUP_RECOVERY.md#audit-integrity).

## 8. State and persistence
- PostgreSQL is the only source of truth. The SPA holds a snapshot from `GET /api/state` (scoped to the signed-in person), refreshes it after each change and polls every 15 seconds.
- Schema changes go through Alembic migrations, applied on API start.
- The browser stores only display preferences: theme mode (`privex.themeMode`) and sidebar state (`privex.sidebar`). The prototype's `privex.state` and `privex.session` keys are deleted on start. The session is an HttpOnly cookie that page scripts cannot read.

## 9. UI architecture
- Routes are declared once in `src/routes.tsx`: each page is a lazily loaded chunk with a page-shaped skeleton, preloaded on link hover/focus and in idle time after the first page renders.
- Motion primitives and tokens live in `src/motion/index.tsx` (see DESIGN_DECISIONS D16).
- `AppShell` = collapsible Sidebar (grouped navigation, assistant, settings, profile) + Topbar (breadcrumbs, global search, notifications, Appearance menu, profile menu with sign-out) + routed page inside an error boundary + Assistant panel.
- Reusable components: `Card`, `StatCard`, `Badge`, `Tabs`, `Segmented`, `Tooltip`, `DataTable` (sorting, pagination), `Modal` (optional dark focus header), `Drawer`, `ConfirmDialog`, `PermissionExplainer`, `AccessDiffView`, `InheritanceGraph`.
- Design tokens in `tailwind.config.js`: neutral `slate` scale (canvas `#F5F7F9`, border `#E5E9EE`, text `#18232D` / `#697586` / `#98A2B3`), teal `brand` accent (`#0F766E`), semantic `success` / `warning` / `critical` / `info`, dark surfaces `navy`, and CSS-variable colours `nav-*` (sidebar) and `ink-*` (dark focus panels) that change with `data-theme`. Component classes (`.btn-*`, `.card`, `.input`, `.menu`, `.ink`) live in `src/styles/index.css`. See DESIGN_DECISIONS D11, D15, D16.

## 10. Verification
`scripts/verify.ts` is bundled with esbuild and run in Node (`npm run verify`). It drives the prototype store actions against a fresh seed with the same `finalize()` pipeline and asserts 95 behaviours. The server has its own pytest suite; see [docs/TESTING.md](docs/TESTING.md).
