# PRIVEX — Requirements

**Product:** PRIVEX — Intelligent Database Access Governance
**Tagline:** Secure access. Smarter permissions. Complete visibility.
**Type:** Full-stack application (React SPA, FastAPI, PostgreSQL) with a fictional demo organisation. Originally built as a browser-only prototype; this document records the requirements of that prototype. Server-side requirements and their implementation are in [docs/BACKEND_ARCHITECTURE.md](docs/BACKEND_ARCHITECTURE.md), [docs/SECURITY_ARCHITECTURE.md](docs/SECURITY_ARCHITECTURE.md) and [docs/TESTING.md](docs/TESTING.md).

This document lists the requirements PRIVEX was built against and where each one is implemented. Status legend: ✅ implemented and verified · 🟡 implemented with a documented simplification.

## 1. Goals
1. Show who can access which databases, and **why** (origin of every permission).
2. Govern change: requests, approvals, temporary access, emergency access, reviews and lifecycle events.
3. Detect and explain risk, and make remediation measurable.
4. Keep a complete, exportable audit trail.
5. Look and behave like a coherent enterprise SaaS product.

## 2. Non-goals
- Connecting to, or changing, real databases.
- Real authentication / identity-provider integration.
- Multi-user server persistence.

## 3. Personas
| Persona | Example | Needs |
|---|---|---|
| Governance administrator | Ananya Iyer (Head of Security & Access Governance) | Full visibility, remediation, reporting |
| Data owner / approver | Priya Venkatesh (Finance), Sanjay Kulkarni (HR) | Approve with context, certify access |
| Employee | Rahul Sharma (Senior Backend Developer) | Request access, understand own permissions |
| Auditor | Any persona | Filter and export evidence |

Each persona is a separate sign-in account in demo mode. There is no persona switching; sign out and sign in as another person.

## 4. Functional requirements

### 4.1 Overview — `src/pages/Dashboard`
| ID | Requirement | Status |
|---|---|---|
| OV-1 | KPIs: employees, database assets, active permissions, pending requests, temporary grants, expiring permissions, high-risk findings, overprivileged accounts — computed from state (`useMetrics`) | ✅ |
| OV-2 | Charts: access activity, risk distribution, permission distribution | ✅ |
| OV-3 | Recent security events, pending approvals, expiring access, security alerts, quick actions | ✅ |

### 4.2 Access Explorer — `src/pages/AccessExplorer`
| ID | Requirement | Status |
|---|---|---|
| AE-1 | Person view: profile, department, direct, inherited, role and group memberships, effective permissions, origin, expiry, risk indicators | ✅ |
| AE-2 | Database view: details, engine, schemas, tables, users with access, roles/groups providing access, direct vs inherited, effective access | ✅ |
| AE-3 | Visual permission inheritance (e.g. Rahul Sharma → Engineering Team → Developer → core_banking_app_rw → core_banking_readonly → effective permissions) | ✅ |
| AE-4 | Explain each permission's origin; distinguish direct from inherited | ✅ |
| AE-5 | What-if simulation of adding/removing a group or role, with impact preview and apply | ✅ |

### 4.3 People & Teams — `src/pages/People`
| ID | Requirement | Status |
|---|---|---|
| PT-1 | Directory, profiles, departments, designations, managers, teams, roles, access summaries | ✅ |
| PT-2 | Joiner: baseline access from department, preview, create | ✅ |
| PT-3 | Mover: identify memberships and direct grants tied to the old job, before/after comparison, apply | ✅ |
| PT-4 | Leaver: list every permission requiring revocation (direct and inherited), revoke all, deactivate | ✅ |

### 4.4 Database Inventory — `src/pages/Databases`
| ID | Requirement | Status |
|---|---|---|
| DB-1 | PostgreSQL, MySQL, SQL Server, Oracle, MongoDB; at least 8 assets | ✅ (8 assets) |
| DB-2 | Name, engine + version, environment, owner, criticality, sensitivity, number of users, number of roles | ✅ |
| DB-3 | Database → Schema → Table → Column exploration | ✅ |
| DB-4 | Engine-specific concepts preserved behind a normalised model | ✅ (`services/engines.ts`) |

### 4.5 Access Request Center — `src/pages/Requests`
| ID | Requirement | Status |
|---|---|---|
| AR-1 | Fields: database, schema/table, permission, duration, justification (+ ticket) | ✅ |
| AR-2 | SELECT, INSERT, UPDATE, DELETE, EXECUTE, CREATE, ALTER, DROP, ADMIN | ✅ |
| AR-3 | Statuses Pending / Approved / Rejected / Expired / Cancelled | ✅ |
| AR-4 | Validation: required fields, 20-char justification, admin/DROP ≤ 72h, duplicate pending request | ✅ |
| AR-5 | State updates and audit event on submission | ✅ |

### 4.6 Approval Center — `src/pages/Approvals`
| ID | Requirement | Status |
|---|---|---|
| AP-1 | Inspect request, justification, plain-language explanation | ✅ |
| AP-2 | Compare existing vs requested access | ✅ |
| AP-3 | Preview consequences (table-level diff, SoD conflicts, requester risks, production write warning) | ✅ |
| AP-4 | Approve / reject with comments (comment mandatory on reject), duration override | ✅ |
| AP-5 | Every decision audited; self-approval blocked | ✅ |
| AP-6 | Extension requests approved/rejected here | ✅ |

### 4.7 Temporary Access — `src/pages/TemporaryAccess`
| ID | Requirement | Status |
|---|---|---|
| TA-1 | Grants with start, expiry, duration, approval status, justification | ✅ |
| TA-2 | Extension requests, revocation | ✅ |
| TA-3 | Lifecycle: Request → Approval → Activation → Expiry warning → Expiration → Audit event | ✅ |
| TA-4 | Real date calculations; time simulation control | ✅ |

### 4.8 Risk Center — `src/pages/RiskCenter`, `services/risk.ts`
| ID | Requirement | Status |
|---|---|---|
| RC-1 | Detect: dormant accounts, excessive privileges, unused permissions, shared credentials, former employees with access, long-running temporary access, conflicting permissions, sensitive database exposure, unusual access patterns | ✅ (9 rules) |
| RC-2 | Each finding: ID, severity, affected resource, description, evidence, explanation, remediation, status | ✅ |
| RC-3 | Investigation (notes, status changes) and remediation | ✅ |
| RC-4 | Metrics update after resolution | ✅ |

### 4.9 Access Reviews — `src/pages/AccessReviews`
| ID | Requirement | Status |
|---|---|---|
| RV-1 | Campaign, reviewer, employees, permissions, deadline, decisions, completion % | ✅ |
| RV-2 | Keep / Revoke / Modify, applied to state with impact preview | ✅ |
| RV-3 | Create new campaigns | ✅ |

### 4.10 Emergency Access — `src/pages/EmergencyAccess`
| ID | Requirement | Status |
|---|---|---|
| EM-1 | Reason, incident reference, database, permission, requesting employee, expiry | ✅ |
| EM-2 | Activation without approval, every action recorded | ✅ |
| EM-3 | Mandatory post-incident review (requester cannot review own session) | ✅ |

### 4.11 Audit Trail — `src/pages/AuditTrail`
| ID | Requirement | Status |
|---|---|---|
| AU-1 | Records requests, approvals, rejections, grants, revocations, expirations, emergency access, transfers, deactivations, risk remediation, review decisions | ✅ |
| AU-2 | Timestamp, actor, action, affected employee, affected resource, previous state, new state, event ID | ✅ |
| AU-3 | Filtering, inspection, CSV export, printable report | ✅ |

### 4.12 Reports — `src/pages/Reports`, `services/reports.ts`
| ID | Requirement | Status |
|---|---|---|
| RP-1 | Effective Access, User Permission, Database Exposure, Privileged Account, Temporary Access, Expired Permission, Access Review, Security Risk | ✅ |
| RP-2 | Filtering and export (CSV + print) | ✅ |

### 4.13 Intelligence
| ID | Requirement | Status |
|---|---|---|
| IN-1 | Permission Explainer | ✅ `services/explainer.ts` |
| IN-2 | Access Impact Preview | ✅ `services/permissions.ts#diffAccess`, `services/impact.ts` |
| IN-3 | Least-privilege recommendations with reasoning | ✅ `services/recommendations.ts` |
| IN-4 | Access comparison (requested, transfer, recommended) | ✅ |
| IN-5 | PRIVEX Assistant, deterministic, no API key, simulated recommendations labelled | ✅ `services/assistant.ts` |

## 5. Non-functional requirements
| ID | Requirement | Status |
|---|---|---|
| NF-1 | React + TypeScript + Vite + Tailwind + Lucide + Recharts + React Router + LocalStorage + date-fns; runs with `npm run dev` | ✅ |
| NF-2 | Light and dark themes | ✅ |
| NF-3 | Responsive layouts (verified at 375px) | ✅ |
| NF-4 | Persistence across refresh | ✅ |
| NF-5 | All mutations update shared state | ✅ single store |
| NF-6 | Strongly typed entities; permission logic in services; no duplicated business logic | ✅ |
| NF-7 | PRIVEX branding in login, sidebar, dashboard, browser title, loading screen, notifications, docs, exports | ✅ |
| NF-8 | No production database connection | ✅ |
| NF-9 | Accessibility basics: keyboard shortcuts, Escape closes dialogs, labelled controls, focus rings | 🟡 not formally audited (automated contrast scan passes) |
| NF-10 | Role-based permissions (admin / data owner / employee), enforced in UI and store | ✅ client-side only |
| NF-11 | Input validation, output escaping, CSV formula-injection protection | ✅ |
| NF-12 | Server-side authentication, authorisation and tamper-evident audit log | ❌ out of scope (prototype) |
