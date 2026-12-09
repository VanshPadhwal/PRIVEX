# Report 3: Frontend audit

Scope: `src/` (React 18 + TypeScript strict + Vite 6). Re-run on 9 Dec: `npm run typecheck` (clean), `npm run lint` (clean), `npm run verify` (100 passed, 0 failed). Browser behaviour was last observed on 1 Dec (deployment unreachable on 9 Dec).

## How data flows
- **Authoritative data comes from the API.**
  - `AppStore` loads `GET /api/auth/me`, then the tenant- and role-scoped snapshot `GET /api/state`.
  - It polls every 15 s while the tab is visible, and refreshes after every action.
  - Every mutation goes through `createApiActions` (`src/api/actions.ts`, 28 actions) or the typed clients (`connectors.ts`, `org.ts`, `auth` in `client.ts`).
- **The browser computes presentation:** dashboard metrics, effective-permission graphs, explanations, what-if diffs, reports, search and the assistant all run on the server snapshot.
  - The server enforces every rule independently; parity tests compare the TypeScript and Python engines.
- **Legacy offline layer.**
  - `createActions` (local mutations, about 450 lines in `AppStore.tsx`) and `src/data/mock/*` are no longer used for runtime data.
  - They remain for `scripts/verify.ts` and the seed export, and duplicate business rules that now live in the backend (maintenance debt).
- **Browser storage** holds display preferences only:
  - `localStorage`: theme mode (`privex.mode`), sidebar state, sidebar group collapse; removal of the legacy `privex.state`/`privex.session` keys.
  - `sessionStorage`: `privex.booted` (intro animation).
  - No tokens or governance data. The session cookie is HttpOnly; the CSRF cookie is readable by design (double submit).

## Pages and routes
| Route | Page | Purpose | Main actions → backend | Auth / role gating (UI hints; server enforces) | Status |
|---|---|---|---|---|---|
| `/login` | Login | Sign in; second-factor step; MFA enrolment when required | `POST /auth/login`, `/auth/mfa/verify`, `/auth/mfa/setup|enable` | Public | REAL |
| `/register` | RegisterPage | Self-service workspace sign-up | `GET /orgs/registration`, `POST /orgs/register` | Public; hidden when disabled | REAL |
| `/activate`, `/reset-password`, `/forgot-password` | Token pages | Activation, reset, forgot | `/auth/activate`, `/auth/password/reset|forgot` | Public | REAL (reset e-mail not delivered) |
| `/` | Dashboard | KPIs, risk summary, activity charts, expiring access | Read-only snapshot | Signed in | REAL metrics; **header shows hard-coded "Veridian Finserv"** (BROKEN); activity charts use demo telemetry (SIMULATED) |
| `/access-explorer` | Access Explorer (Person, Database, Recommendations views) | Effective access, inheritance graph, what-if, recommendations | Recommendations apply/dismiss → API; the rest is client-side | Signed in; admin actions gated | REAL |
| `/people` | People & Teams + JML | Directory; Joiner, Mover, Leaver; status; memberships | `/people*` | Admin actions gated | REAL (no department CRUD UI) |
| `/databases` | Database inventory | Browse databases, schemas, tables, classified columns | Read-only | Signed in | PARTIAL: no UI to register databases or add schemas/tables |
| `/access-requests` | Requests + RequestForm | Submit/cancel requests, impact preview | `/requests*` | Signed in | REAL |
| `/approvals` | Approvals | Decide requests/extensions; dual-approval progress | `/requests/{id}/decision`, `/extensions/{id}/decision` | Owner/admin | REAL |
| `/temporary-access` | Temporary Access | Time-bound grants, extensions, demo clock | `/grants/*`, `/system/demo-clock` | Signed in; demo clock only in demo mode | REAL (demo clock SIMULATED by design) |
| `/connectors` | DB Connectors | Connections, test, discover, plan/approve/execute/verify, health | `/connectors*`, `/connector-operations*` | `connectors.manage` / data owner | REAL for PostgreSQL; uncommitted engine forms UNVERIFIED |
| `/risk-center` | Risk Center | Findings, scan, status, notes, remediation | `/risks/*` | `risk.manage` for changes | REAL (usage-based rules fed by demo telemetry) |
| `/access-reviews` | Access Reviews | Campaigns and decisions | `/reviews*` | `reviews.manage` / reviewer | REAL |
| `/emergency-access` | Emergency Access | Break-glass request/approve/revoke/review; eligible groups | `/emergency*` | Signed in; admin policy | REAL |
| `/audit-trail` | Audit Trail | Filter and export events | Snapshot (latest 2,000) | `audit.read` sees everything | PARTIAL: no server paging |
| `/reports` | Reports | Eight reports, CSV, print | Client-side | Signed in | REAL (PDF = browser print) |
| `/settings` | Settings + Security + Organization + AccountsAdmin | Theme, account, password, MFA, sessions, history, organisation policy, custom roles, deletion, members, invitations, audit verification | `/auth/*`, `/org*`, `/admin/accounts*`, `/audit/verify` | Per permission | REAL |
| `/help` | Help | Static guidance | — | Signed in | REAL (static) |
| `/profile` | Profile | Own requests, access, risks | Snapshot | Signed in | REAL |
| `*` | NotFound | 404 | — | — | REAL |

Shell components:
- **Topbar:** global search over the snapshot (client-side), notifications (`/notifications/*`), sign-out.
- **Sidebar:** navigation and collapse state in localStorage.
- **AssistantPanel:** deterministic keyword answers, not AI.
- **AppShell:** auth guard, loading and "server unreachable" states, second-factor redirect.

## Interactive elements
No button was found that does nothing or is a placeholder (searched for `onClick={() => {}}`, "coming soon", TODO/FIXME). Every mutating button calls an API action. Buttons that act only locally do so by design: theme, sidebar, filters, report selection, CSV download, print, what-if simulation, search.

## UI issues found
| Severity | Issue | Evidence |
|---|---|---|
| Medium | Dashboard header shows the demo company name "Veridian Finserv" in **every** workspace | `Dashboard.tsx:79` imports `ORGANISATION_NAME` from `src/data/mock/organisation.ts`. The real name is available in `auth.me.organization.name`. |
| Medium | No UI to register databases, create departments or add schemas/tables; new workspaces must use the API, and can request only database-wide access because the inventory has no schemas | `POST /api/org/databases`, `/api/org/departments` exist; no page calls them |
| Low | Audit Trail shows at most the latest 2,000 events; older events are unreachable in the UI although `GET /api/audit` pages them | `snapshot.py AUDIT_LIMIT = 2000` |
| Low | Recommendations are generated in the browser while `GET /api/recommendations` exists unused (two implementations to keep in sync; parity is tested) | `RecommendationsView.tsx` |
| Low | Help text still describes PostgreSQL as the only connector. Correct for the committed baseline; must change when Phase 13 lands. | `Help.tsx` |
| Low | Checkboxes in organisation policy have accessible name "on" in the accessibility tree (label text not associated) | Browser accessibility read, 1 Dec |
| Info | Large legacy offline action layer and mock data kept only for offline checks | `AppStore.tsx createActions`, `src/data/mock` |

## Responsiveness and accessibility
- Layouts use Tailwind breakpoints (grid `sm:`/`lg:`/`xl:`), and dialogs use a focus trap (`useFocusTrap`).
- Screens were spot-checked at desktop width only (1 Dec). Mobile and assistive-technology behaviour is **UNVERIFIED**: there is no automated accessibility or cross-browser testing.
