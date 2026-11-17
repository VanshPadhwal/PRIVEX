# PRIVEX — Design Decisions

Each decision records the context, the choice, and its trade-off.

## D1. Client-only architecture with a single store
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

## D11. Visual design
- Navy sidebar + light canvas evokes a security console while keeping data surfaces bright; a matching dark theme uses the same tokens.
- Colour is semantic only: red = critical/destructive, amber = warning/direct grant, blue = inherited/primary, green = success/standard. Privilege chips are coloured by category (read, write, structure, admin).
- The inheritance graph uses dashed amber edges for direct grants and solid blue for inherited paths; it scales to fit and highlights paths on hover.
- Logo: a shield (security) containing a "P" formed like an access path, with a green "granted" node.

## D12. Persona-based sign-in
**Decision:** a persona picker with simulated SSO instead of username/password.
**Why:** demonstrations need fast switching between administrator, approver and employee views, and the prototype should not collect credentials.

## D13. Role-based permissions over a persona model
**Context:** QA found that any persona could approve any request.
**Decision:** three capability levels — governance administrator, data owner (per database), employee — implemented in `services/authz.ts`, enforced in store actions and reflected in the UI with an explanation instead of silent no-ops.
**Why:** an access-governance tool that lets requesters' peers approve each other's access would undermine the controls it demonstrates. Seed decisions already follow the rule (every approved request was decided by the database owner).

## D14. Accessible colour usage
Buttons and badges with white text use the 600/700 shades of the brand colours so text reaches WCAG AA; the brand hues (#3B82F6, #12B76A, #F79009, #F04438) remain as accents, chart colours and icons.

## Limitations

1. **No real integrations** — no database connections, identity provider, ticketing or notification delivery.
2. **Single user / single browser** — state lives in LocalStorage; clearing site data resets it.
3. **Mock telemetry** — usage counts, last-used dates and off-hours activity are seeded, not observed; they do not change as you use PRIVEX.
4. **Column-level privileges, row-level security, DENY semantics and object ownership** are not modelled.
5. **Engine SQL is illustrative** — simplified and never executed.
6. **Assistant** understands a fixed set of intents.
7. **Roles cannot be created or edited in the UI** — membership changes, grants and revocations are supported; role definitions come from seed data.
8. **Detection thresholds** are fixed in code (shown read-only in Settings).
9. **Accessibility** has basic support (labels, keyboard shortcuts, focus rings, Escape to close) but has not been formally audited.
10. **Bundle size** — Recharts is the largest dependency (≈118 kB gzipped); it is split into its own chunk.
11. **Simulated clock and event order** — events recorded while the demo clock is advanced carry future timestamps; after resetting the clock, new events sort below them in the audit trail.
12. **Permission model is persona-based and client-side** — there is no real authentication, so switching persona (including to the administrator) is unrestricted by design, and all checks run in the browser. See the README security section.
13. **Audit trail integrity** — append-only within the application, but stored in LocalStorage without signatures or hash chaining, so it is not tamper-evident against someone editing browser storage.
14. **Storage quota** — if LocalStorage is full, saving fails silently and changes are lost on refresh.
15. **No linter is configured**; code quality relies on strict TypeScript (`noUnusedLocals`, `noUnusedParameters`) and the verification suite.