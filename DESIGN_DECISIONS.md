# PRIVEX — Design Decisions

Each decision records the context, the choice, and its trade-off.

## D1. Client-only architecture with a single store *(superseded by D17)*
**Context:** academic prototype; must run with `npm run dev`, no infrastructure.
**Decision:** no backend. One `AppState`, mutated only through `AppStore.mutate()`, persisted to LocalStorage.
**Trade-off:** single-user, single-browser. In exchange every module reads the same state, so a change made anywhere (a review decision, a remediation) is reflected everywhere immediately.

## D2. Permission logic lives in pure services
**Decision:** `services/permissions.ts` is the only place that resolves inheritance; it has no React dependency.
**Why:** the Explorer, approvals, JML, reviews, risk rules, recommendations, reports and the assistant must agree. A pure module is also testable headlessly (`npm run verify`).

## D3. Keep the full inheritance path on every effective permission
**Decision:** `EffectiveEntry.path` stores `employee → group → role → parent role …` rather than just the final privilege set.
**Why:** "explain where each permission comes from" and "distinguish direct from inherited" are core requirements. Paths make the graph, the drawer explanations, review routing (which membership to remove) and remediation options possible without recomputation.

## D4. Table-level impact diffs
**Decision:** previews project grants onto catalogue tables (`expandToTables`) and diff per table.
**Why:** schema-level comparisons hide real changes (a schema grant on top of a table grant). Table-level diffs produce precise statements such as "this will give Sneha access to 1 additional table" and flag classified columns.
**Trade-off:** column-level grants are not modelled.

## D5. Normalised privileges with engine adapters
**Decision:** nine normalised privileges and a three-level scope, mapped to native syntax per engine (`services/engines.ts`).
**Why:** governance needs one vocabulary across PostgreSQL, MySQL, SQL Server, Oracle and MongoDB, but DBAs need native terms. Engine quirks are surfaced explicitly (e.g. Oracle 19c schema grants expanded per table; MongoDB collection grants need custom roles).
**Trade-off:** generated statements are illustrative and simplified; they are never executed.

## D6. Risk findings are reconciled, not just listed
**Decision:** detection rules are deterministic functions; findings are keyed by `type:subject` and reconciled after every mutation.
**Why:** the requirement "update risk metrics after resolution" should hold no matter *where* the fix happens. Keys keep IDs stable across scans; remediated findings reopen if the condition returns; accepted risks are respected.

## D7. DBAs are exempt from segregation-of-duties rules
**Context:** a DBA's ADMIN on hr-payroll technically implies both "change salaries" and "change bank details".
**Decision:** SoD rules apply to non-DBA titles only; DBA administrative access is covered by the Privileged Account Report and break-glass controls.
**Why:** flagging every DBA under business SoD rules creates noise and an unhelpful remediation ("remove the DBA from Database Administrators").

## D8. Simulated time instead of mocked dates
**Decision:** all "now" calculations use `Date.now() + timeOffsetMs`; seed dates are relative to first load.
**Why:** demonstrations need expiry within minutes, but the logic must be real date arithmetic. The offset can only move forward in the UI; expired grants stay expired after a reset, as they would in production.

## D9. Deterministic assistant, clearly labelled
**Decision:** keyword intent detection routed to the same services; recommendations carry a *Simulated* label.
**Why:** no API key, reproducible answers, and no risk of the assistant inventing permissions. **Trade-off:** limited phrasing flexibility — the panel offers suggested questions.

## D10. Governance guardrails in the UI
- Self-approval is blocked; break-glass requesters cannot review their own session.
- Rejections, risk acceptance and review revocations require a written reason.
- Admin/DROP requests are capped at 72 hours; break-glass at 8 hours.
- Destructive actions use confirmation dialogs that restate the impact.

## D11. Visual design — hybrid light + dark
**Principle:** dark where identity and focus matter, light where reading and productivity matter, teal where action and attention matter.
- **Dark (navigation and focus):** the sidebar (`#101820`), the dashboard's security overview, the profile identity panel, the simulated-clock panel, the assistant header and the break-glass dialog header. Only one dark "focus" panel appears per page, so contrast stays meaningful.
- **Light (workspace):** canvas `#F5F7F9`, white surfaces, `#E5E9EE` borders, primary text `#18232D`, secondary `#697586`, muted `#98A2B3`. Tables, forms, management pages, reports and settings stay light.
- **Accent:** deep teal `#0F766E` (hover `#115E59`, soft `#E6F4F1`) is reserved for primary actions, the active navigation item, focus rings and links. Decorative card icons are neutral.
- **Semantic colour only:** success `#15803D`, warning `#B7791F`, danger `#DC4444`, information `#2563EB`. Privilege chips keep their category colours (read, write, execute, structure, admin). No gradients, glow or glass effects.
- **Typography:** Inter; page titles 22–24 px semibold with tight tracking, card titles 14.5 px, body 13–13.5 px, tabular figures for numbers. Heavy and extra-bold weights were removed.
- **Shape:** 12 px card radius, 8 px controls, 6 px badges (no pill-shaped buttons). Shadows are a single hairline on cards and a soft drop shadow only on floating layers.
- The inheritance graph uses dashed amber edges for direct grants and solid teal for inherited paths; it scales to fit and highlights paths on hover.
- Logo: a flat teal shield containing a "P" formed like an access path, with a light "granted" node; it reads on both dark and light surfaces.

## D12. Persona-based sign-in *(superseded by D18)*
**Decision:** a persona picker with simulated SSO instead of username/password.
**Why:** demonstrations need fast switching between administrator, approver and employee views, and the prototype should not collect credentials.

## D13. Role-based permissions *(now enforced on the server; see D17)*
**Context:** QA found that any persona could approve any request.
**Decision:** three capability levels — governance administrator, data owner (per database), employee — implemented in `services/authz.ts`, enforced in store actions and reflected in the UI with an explanation instead of silent no-ops.
**Why:** an access-governance tool that lets requesters' peers approve each other's access would undermine the controls it demonstrates. Seed decisions already follow the rule (every approved request was decided by the database owner).

## D14. Accessible colour usage
Buttons and badges with white text use the 600/700 shades (teal `#0F766E`, success `#15803D`, danger `#C93636`) so text reaches WCAG AA. Badge text uses the 700 shade on the 50 tint. Muted grey (`#98A2B3`) is used only for placeholders and large or decorative text; small secondary text on white uses `#697586`.

## D15. Three theme modes
**Decision:** `hybrid` (default), `light` and `dark`, chosen from the top-bar Appearance menu or Settings and stored in `localStorage['privex.themeMode']`. An inline script in `index.html` applies the mode before first paint.
**How:** the workspace uses Tailwind `dark:` variants (the `dark` class is set only in dark mode). The sidebar and focus panels read CSS variables (`--nav-*`, `--ink-*`) defined per `data-theme`, so the same markup is dark in hybrid and dark mode and light in light mode. A previously saved `privex.theme = dark` is honoured once; everything else starts in hybrid.

## D16. Motion system
**Decision:** motion is functional feedback, not decoration: 150–250 ms for interactions, ease-out on entry and ease-in on exit, transform and opacity only (height only for small disclosures), no bounce, glow or looping decoration. Animation never delays an action.
**How:** one module, `src/motion/index.tsx`, holds the tokens (`DUR`, `EASE`, `STAGGER`, `T`), shared variants (`fadeUp`, `fadeIn`, `popover`, `listItem`, `stagger`) and primitives:
- `Stagger` / `StaggerItem` / `Reveal` for page sections and lists entering in sequence;
- `Popover` for menus and search results that animate in and out;
- `Collapse` for the sidebar groups;
- `Swap` to cross-fade a changing status, severity, badge count or page number (never on first render);
- `AnimatedNumber` for count-up KPIs: it writes the DOM directly instead of re-rendering per frame, keeps the true value in screen-reader text and animates later data changes from the current number;
- `useChartMotion` so Recharts animation follows the tokens and reduced-motion preference;
- `Skeleton` / `PageSkeleton` for route loading.

`ActionButton` adds a spinner (for real async work) and a brief success check without changing the button's width. Toasts dismiss themselves from a CSS timer bar (4.5 s success, 5 s info, 7 s warning, 9 s error), pause on hover or focus, and stack at most four. Theme changes use the View Transitions API for a whole-page cross-fade (falling back to colour transitions).

**Accessibility:** `MotionConfig reducedMotion="user"` and a `prefers-reduced-motion` CSS block remove movement while keeping state changes visible (values appear immediately, dialogs open instantly, the toast timer keeps its real duration). Dialogs and drawers trap Tab, close on Escape and restore focus to their opener. Forms focus the first field; read-only drawers focus the panel itself.

**Security-critical actions** keep their explicit confirmation dialogs (approve, reject with a reason, break-glass, remediation, revocation); animation only reinforces what the dialog and toast already state.

**Cost:** `motion` is a separate cached chunk (about 60 KB gzipped). Pages are now code-split and preloaded on link hover and in idle time, so the main bundle fell from about 400 KB to about 190 KB.

## D17. Server-owned state and authorisation
**Context:** client-side state and checks could be edited from developer tools, so the prototype could not support real decisions.
**Decision:**
- FastAPI and PostgreSQL own all governance data. Each operation is authorised on the server from the session, never from role information sent by the client.
- The SPA receives a snapshot scoped to the signed-in person and sends changes to the API.
- The TypeScript rule engines were ported to Python. Parity tests check that both produce the same findings and effective access.

**Trade-off:** the app now needs infrastructure (PostgreSQL, an API process), in exchange for enforceable controls, multi-user consistency and a durable audit trail.

## D18. Password sign-in with server sessions; no persona switching
**Decision:**
- Email and password sign-in, with Argon2id hashes.
- An opaque random session token in an HttpOnly cookie; only its hash is stored.
- Double-submit CSRF token and Origin check; lockout and per-IP throttling.
- Accounts are created by administrators and activated through one-time links. There is no default administrator: `privex create-admin` prompts for a password.
- Demo accounts get random passwords, written to a git-ignored file.

**Why:** persona switching let anyone act as the administrator. Opaque sessions (rather than JWTs) can be revoked immediately: sign out everywhere, deactivation, leaver processing.
**Not done:** SSO/OIDC and MFA. Recommended in front of PRIVEX for production.

## D19. Database changes are separate, approved operations
**Decision:**
- Approving a request records a grant in PRIVEX only.
- Changing a real database is a separate *connector operation*: SQL generated from validated identifiers and previewed → approved by someone other than the planner → executed with explicit (and, for high-risk scope, typed) confirmation on a connection an administrator has switched to *managed* → verified by reading the catalogue back.
- Connections start read-only. Arbitrary SQL is never accepted.

**Why:** "generating SQL" must never be mistaken for "the permission changed". Every step is separately audited.

## D20. Hash-chained, append-only audit trail
**Decision:** a database trigger blocks UPDATE, DELETE and TRUNCATE on `audit_events`. Each event stores the hash of its content plus the previous hash, and events are inserted under an advisory lock so the chain stays linear.
**Limit:** tamper-evident, not tamper-proof. A database superuser can rewrite the whole chain, so the head hash should be anchored externally.

## Limitations

1. **Limited integrations** — PostgreSQL connectors only (other engines are designs). No identity provider, ticketing or email delivery.
2. *(Resolved)* State is server-side and multi-user.
3. **Mock telemetry** — usage counts, last-used dates and off-hours activity are seeded, not observed; they do not change as you use PRIVEX.
4. **Column-level privileges, row-level security, DENY semantics and object ownership** are not modelled.
5. **Engine SQL in the Explorer and Inventory is illustrative** for non-PostgreSQL engines. PostgreSQL statements run only through connector operations.
6. **Assistant** understands a fixed set of intents.
7. **Roles cannot be created or edited in the UI** — membership changes, grants and revocations are supported; role definitions come from seed data.
8. **Detection thresholds** are fixed in code (shown read-only in Settings).
9. **Accessibility** has basic support (labels, keyboard shortcuts, focus rings, Escape to close) but has not been formally audited.
10. **Bundle size** — Recharts is the largest dependency (≈118 kB gzipped); it is split into its own chunk.
11. **Simulated clock and event order** — events recorded while the demo clock is advanced carry future timestamps; after resetting the clock, new events sort below them in the audit trail.
12. *(Resolved)* Authentication and authorisation are server-side. No SSO or MFA yet.
13. **Audit trail integrity** — append-only and hash-chained in PostgreSQL. Tamper-evident, but not proof against a database superuser rewriting the whole chain (D20).
14. *(Resolved)* LocalStorage holds only display preferences.
15. **Frontend linting** — no ESLint configuration; the frontend relies on strict TypeScript and the verification suite. The backend uses Ruff (lint and format).