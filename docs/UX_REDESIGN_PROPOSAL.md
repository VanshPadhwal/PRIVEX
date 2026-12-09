# PRIVEX UI/UX simplification: inspection and proposal

Status: **proposal, awaiting approval**. Nothing in this document has been implemented. Prepared on 9 Dec 2026, working on top of the uncommitted strict destination-approval work on `main`.

## 1. Current navigation inventory

**Sidebar** (`src/components/layout/nav.ts`, `Sidebar.tsx`): three collapsible groups, saved in `localStorage`. The group holding the current page always stays open.

| Group | Item | Route | Badge |
|---|---|---|---|
| Workspace | Overview | `/` | |
| Workspace | Access Explorer | `/access-explorer` (tabs: person, database, recommendations) | |
| Workspace | People & Teams | `/people` (tabs: directory, departments, groups, roles, jml) | |
| Workspace | Database Inventory | `/databases` (tabs: inventory, engines; catalogue drawer with schemas and tables) | |
| Access | Access Requests | `/access-requests` | |
| Access | Approvals | `/approvals` | pending |
| Access | Temporary Access | `/temporary-access` (tabs: active, history) | expiring |
| Access | DB Connectors | `/connectors` | |
| Security | Risk Center | `/risk-center` | high risk |
| Security | Access Reviews | `/access-reviews` | pending items |
| Security | Emergency Access | `/emergency-access` | reviews |
| Security | Audit Trail | `/audit-trail` | |
| Security | Reports | `/reports` (8 report types) | |
| Bottom | Settings | `/settings` | |
| Bottom | Help & Documentation | `/help` | |
| Footer card | Profile | `/profile` | |

**Topbar:**
- breadcrumb (PRIVEX › group › page);
- global search with a **Ctrl K** shortcut (it focuses the search box; there is no command palette);
- notifications;
- appearance (hybrid / light / dark);
- profile menu.

**Elsewhere:**
- Assistant panel (**Ctrl J**).
- Collapse toggle with tooltips.
- Mobile drawer.

## 2. Current page inventory

There are 16 routed pages, all lazy-loaded with skeletons (`src/routes.tsx`), plus Login, Register, Activate, Reset and Forgot (`App.tsx`). Data comes from the server (`GET /api/state` and the dedicated APIs). The demo organisation's data is seeded **server-side**.

Settings is one long page with these sections:
- Appearance;
- Account;
- Demonstration clock;
- Detection policy (read-only);
- Server data;
- MFA/sessions (`Security.tsx`);
- Organisation (details, sign-in policy, custom roles);
- Connector destinations (new);
- Sign-in accounts (`AccountsAdmin.tsx`);
- About.

## 3. Duplicate and confusing navigation

1. **The sidebar ignores permissions.** Every item is shown to every role, for example Audit Trail or Connectors to a plain employee. The server refuses the data, so these users get empty or failed pages.
2. **Settings mixes personal and administrative items.** Appearance and MFA sit beside organisation policy, members, roles and connector destinations on one long page, with no anchors and no deep links.
3. **"Users" lives in two places:**
   - People › Directory: governance identities;
   - Settings › Sign-in accounts: login accounts and roles.
4. **"Roles" lives in two places:**
   - People › Roles: database roles;
   - Organisation › Custom roles: PRIVEX permissions.

   Both are called "roles".
5. **Grants have no single home.** Access Explorer, Temporary Access and Reports › Effective Access each show part of them.
6. **Schemas and tables** exist only inside a drawer on Database Inventory, so there is no way to link to them.
7. **"Policies"** is split: detection thresholds are read-only in Settings, and the sign-in policy is in Organisation.
8. **Profile** is reachable in three ways: the sidebar footer, the topbar menu and a hidden `bottomNav` item. This is harmless, but the labels differ ("User Profile" / "My profile & access").
9. **"Overview" is labelled as the Dashboard**, and the breadcrumb section "Workspace" means nothing to users.

## 4. Broken, misleading or placeholder controls found

| Where | Problem |
|---|---|
| Dashboard header | Hard-coded `Veridian Finserv` (`data/mock/organisation.ts`) shown for **every** organisation |
| Dashboard "Database assets" card | Hard-coded hint "5 engines" |
| Dashboard Quick actions | "Run risk scan", "Start review" and "Export audit CSV" are shown to users without `risk.manage`, `reviews.manage` or `audit.read`, and fail on the server |
| Dashboard "Access activity" | Session counts come from usage statistics, which are synthetic in the demo org, but the chart does not say so (other pages do) |
| Topbar profile menu | The role label is "Governance administrator" or else "Employee", which is wrong for `org_owner` and `db_admin` |
| Settings › About | "The seeded organisation… is fictional" is shown to real organisations too |
| Settings › Demonstration clock | Shown outside demo mode (with a disabled state) |
| Database Inventory › Engines | Illustrative statements use a hard-coded person (`rahul.sharma`) |
| Connector destinations (new) | Reject and Revoke use `window.prompt` instead of the app's modal |
| Ctrl K | Only focuses the search box: no actions, no pages, no keyboard help |

No dead `onClick={() => {}}` handlers were found. Every button has a handler. I have **not yet** clicked through every control in a browser; that audit happens per phase (section 10).

## 5. Existing design and motion systems (kept)

**Design:**
- Tailwind tokens: `nav-*` (navy sidebar), `brand-*` (teal), and the semantic colours `success`, `warning`, `critical` and `info`;
- the `canvas` workspace;
- `btn-*`, `input`, `menu` and `kbd` classes;
- `components/common/ui.tsx`: PageHeader, Card, StatCard, Badge, Tabs, Segmented, EmptyState, Callout, KeyValue, Field and SearchInput;
- `DataTable`, `Modal` and `Drawer` (with a focus trap), and `Tooltip`.

**Motion** (`src/motion`):
- tokens of 150–250 ms;
- Stagger, Reveal, Popover, Collapse, Swap, AnimatedNumber and Skeleton/PageSkeleton;
- reduced motion is handled twice: `MotionConfig reducedMotion="user"` plus a CSS guard.

Already present: page fade, sidebar width animation, active-pill `layoutId`, toasts and skeleton loading.

**The redesign builds on these; it does not replace them.**

## 6. Proposed navigation

Every item is shown only if the user's permissions allow it (the same `hasPermission` hints; the server still enforces). Proposed labels:

| Section | Item | Destination (existing feature) | Visible to |
|---|---|---|---|
| Overview | Dashboard | `/` | all |
| Access Management | Access Requests | `/access-requests` | all |
| Access Management | Approvals | `/approvals` | all (queue shows what you may decide) |
| Access Management | Active Grants | `/access-explorer`, renamed: person / database / recommendations tabs, plus Temporary Access linked as a tab (`/temporary-access` kept) | all |
| Access Management | Access Reviews | `/access-reviews` | all (campaign creation requires `reviews.manage`) |
| Access Management | Emergency Access | `/emergency-access` | all |
| Infrastructure | Database Connections | `/connectors` | `connectors.manage` / `connectors.execute` |
| Infrastructure | Database Inventory | `/databases` | all |
| Infrastructure | Schemas & Tables | `/databases?view=catalogue`: a new **tab** over the catalogue data that already exists, deep-linkable; no new backend | all |
| Security | Risk Monitoring | `/risk-center` | all (actions need `risk.manage`) |
| Security | Policies | `/settings/policies`: detection thresholds (read-only) and sign-in policy, moved together | `org.manage` edits; others read |
| Audit & Reports | Audit Logs | `/audit-trail` | `audit.read` |
| Audit & Reports | Reports | `/reports` | all |
| Administration | People & Teams | `/people` (directory, departments, groups, JML) | all |
| Administration | Users & Roles | `/settings/accounts`: sign-in accounts and custom PRIVEX roles; database roles remain under People › Roles, renamed "Database roles" | `members.manage` |
| Administration | Organisation | `/settings/organisation` | `org.manage` (others read) |
| Administration | Connector Destinations | `/settings/destinations` | `connectors.manage` or `org.manage` |
| Footer | Settings (personal: appearance, MFA, sessions), Help, Profile | `/settings`, `/help`, `/profile` | all |

**Notes:**
- **"Security Findings / Incidents"** is Risk Monitoring. There is no separate incidents feature, so I will not invent one. Emergency-access reviews stay in Emergency Access.
- **Settings is split into sub-routes** (`/settings`, `/settings/organisation`, `/settings/accounts`, `/settings/destinations`, `/settings/policies`) that reuse the existing components. `/settings` keeps working, and old anchors still resolve.
- **Every existing route stays.** The route table is the same list of paths plus the four settings sub-routes. A refresh on any route works, because the SPA fallback is already in place in nginx and Vite.

## 7. Command palette (Ctrl K / Cmd K)

A new `CommandPalette` (a modal with a focus trap, reusing `Modal`) replaces the focus-the-search shortcut. The topbar search box opens it.

**Groups:**
- **Pages**: the permitted navigation items.
- **Actions**, each listed only with its permission:
  - Request access;
  - Start access review (`reviews.manage`);
  - Run risk scan (`risk.manage`);
  - New connection (`connectors.manage`);
  - Request connector destination;
  - Break-glass access;
  - Open assistant;
  - Toggle theme;
  - Sign out.
- **Search**: the existing `globalSearch` (people, databases, schemas, tables, roles, risks) over the server state.

**Behaviour:**
- arrow keys, Enter and Escape;
- Tab is trapped inside the palette;
- recent pages;
- empty state ("Type to search pages, actions and data") and a no-results state.

## 8. Dashboard

The dashboard keeps its real server data. Changes:
- **Header:** the organisation name comes from `auth.me.organization.name`; `ORGANISATION_NAME` is no longer imported.
- **KPI row:**
  - Databases (with the real engine count);
  - Active grants;
  - Pending approvals;
  - Open security findings (by severity);
  - Expiring within 7 days.
- **Trends:** the 14-day activity chart, labelled "synthetic usage data" in demo organisations, and a governance-events trend from the audit log (always real).
- **Quick actions** are filtered by permission.
- **Empty states** replace zero-filled charts when an organisation has no data.

The posture score, recent activity, pending approvals and expiring grants are kept.

## 9. Design, motion, interactions and accessibility

**Visual identity:** the navy sidebar, light workspace and teal accent are unchanged.

**Consistency:**
- standard page headers with breadcrumbs;
- one toolbar pattern (search + filters + primary action);
- one empty, loading and error state style;
- no new gradients.

**Motion:**
- the sidebar group expand/collapse already uses `Collapse`; add it to the new sections;
- the palette open and close uses the existing `popover` variant;
- button press feedback becomes a shared class (`active:scale-[.98]`);
- all of it is subject to the reduced-motion guards.

**Interactions:**
- `window.prompt` in Destinations is replaced by a confirm/reason modal;
- destructive actions use one shared `ConfirmDialog`;
- every async button gets an `ActionButton` busy state (the component exists) to stop double submission.

**Accessibility:**
- visible focus rings are kept or added;
- `aria-current` on the active item;
- tooltips on the collapsed sidebar (they exist);
- tables become horizontally scrollable on mobile (most already are).

**Verification:** desktop, tablet (768) and mobile (375) in the browser pane, plus reduced-motion emulation.

## 10. Implementation phases (each tested before the next)

1. **Navigation:**
   - permission-aware `nav.ts` with the new sections;
   - settings sub-routes;
   - the Schemas & Tables tab;
   - renamed labels and breadcrumbs.
2. **Command palette.**
3. **Dashboard truthfulness:**
   - organisation name, engine count and permission-filtered quick actions;
   - synthetic-data labels and empty states;
   - topbar role label; About and demo-clock text only in demo mode.
4. **Interaction audit:**
   - click through every page in the browser as owner, db_admin and employee;
   - ConfirmDialog and modal replacements;
   - busy states.
5. **Responsive, accessibility and motion pass.**

**After each phase:**
- `npm run typecheck`, `npm run lint` and `npm run verify`;
- browser checks with screenshots;
- the backend suite is not touched (no backend changes are planned).

## 11. Files expected to change

**New:**
- `src/components/layout/CommandPalette.tsx`;
- `src/components/common/ConfirmDialog.tsx`;
- possibly `src/pages/Settings/Policies.tsx` (a composition of the existing cards).

**Changed:**
- `src/components/layout/{nav.ts, Sidebar.tsx, Topbar.tsx, AppShell.tsx}`, `src/routes.tsx`, `src/App.tsx`;
- `src/pages/Settings/{Settings.tsx, Organization.tsx, Destinations.tsx, AccountsAdmin.tsx}`;
- `src/pages/Dashboard/Dashboard.tsx`;
- `src/pages/Databases/Databases.tsx`;
- `src/pages/People/People.tsx` (label only);
- `src/pages/Help/Help.tsx` (navigation names);
- `src/styles/index.css` (press feedback, focus);
- `scripts/verify` checks if they reference labels.

**Not changed:**
- the backend, schema, authentication/MFA logic and audit;
- tests are not deleted;
- the Phase 13 branch.

## 12. Regression risks

| Risk | Mitigation |
|---|---|
| Hiding nav items by permission could hide a page someone legitimately uses (for example, an employee's own audit view) | Hide only where the server refuses the whole page; otherwise show it with action-level gating. The visibility table above is checked per role in the browser. |
| Settings split could break links (notifications, emails, docs) to `/settings` | `/settings` stays; sub-routes are added; existing links are grepped and updated |
| The Ctrl K change conflicts with the browser or the existing shortcut | The same key is used; `preventDefault` is already in place; Ctrl J (assistant) is unchanged |
| `npm run verify` checks may assert on current labels | Update the checks with intent, never delete them |
| Mobile drawer and palette focus traps interacting | One modal layer at a time; the palette closes the drawer |
| Large diff on Dashboard and Settings | Phased; each phase typechecked, linted, verified and screenshotted |

## Decisions needed before implementing

1. **"Active Grants" label:** rename Access Explorer (recommended), or add a new flat list page. A flat list would be a new page, though it needs no new API.
2. **Settings split:** split into sub-routes (recommended), or keep one page with a sticky section index.
3. **Sidebar visibility:** hide items the role cannot use (recommended), or show them disabled with an explanatory tooltip.
4. **Commit boundary:** the strict destination-approval work is still uncommitted. Should it be reviewed and committed before the UI work starts, so the two changes stay separable? (Recommended; I will not commit without your instruction.)
