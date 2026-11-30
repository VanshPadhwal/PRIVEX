# Connector designs for MySQL, SQL Server, Oracle and MongoDB

> **Status: design only. None of these adapters is implemented or tested.**
> The API refuses to create a connection for these engines (HTTP 422). `GET /api/connectors/capabilities` reports each one as "designed, not implemented". Only the PostgreSQL adapter ([DATABASE_ADAPTERS.md](DATABASE_ADAPTERS.md)) changes real databases.

Each adapter has to implement the same protocol as the PostgreSQL adapter (`backend/app/adapters/base.py`):

| Step | Contract |
|---|---|
| `test_connection` | Connect with a short timeout, report the server version and the connector identity, and warn if the account is over-privileged. |
| `discover` | Read-only inventory: schemas/databases, objects, principals, direct grants and memberships. |
| `plan` | Turn a validated `PermissionSpec` into engine statements without running them. Check every identifier against the catalogue. List privileges that cannot be granted. Flag high-risk plans. |
| `execute` | Run the plan. If the engine cannot run it atomically, use the compensation rules below. |
| `verify` | Read privileges back from the catalogue. `ok` means the target matches the operation. |

The governance rules stay the same for every engine: no arbitrary SQL, identifiers validated and quoted, no grants to superusers, PUBLIC or the connector itself, connections start read-only, and every operation goes plan → approve (not by the planner) → confirmed execute → verify.

## Cross-engine issue: transactional vs non-transactional grants

| Engine | GRANT / REVOKE inside a transaction? | Consequence |
|---|---|---|
| PostgreSQL | Yes | All-or-nothing (implemented). |
| SQL Server | Yes | All-or-nothing with `BEGIN TRAN … COMMIT`. |
| MySQL 8 | No: each GRANT/REVOKE commits implicitly (each statement is atomic on its own) | Needs compensation. |
| Oracle | No: GRANT/REVOKE are DDL and commit implicitly | Needs compensation. |
| MongoDB | No: user and role commands are not part of transactions | Needs compensation. |

For the non-transactional engines the design is:
1. Run statements one at a time and record each one in `ConnectorOperation.result` as it completes.
2. If a statement fails, run the inverse of every completed statement in reverse order (REVOKE for GRANT, and the reverse).
3. Always run `verify` afterwards.
4. If the inverse steps also fail, set a new status, `partially_applied`, and raise a critical risk finding for the database. This needs a migration that adds the status to the `connector_operations` check constraint; that migration is part of the work.

Never report a partly applied operation as `failed (rolled back)` unless verification shows the database is back to its earlier state.

---

## MySQL 8.0 / 8.4

**Driver:** PyMySQL or mysql-connector-python. Neither has an identifier-composition API, so identifiers are checked against `^[A-Za-z_][A-Za-z0-9_$]{0,63}$`, then confirmed in `information_schema`, and only then quoted with backticks (`` ` `` doubled). Values stay bound parameters.

**Model mapping.** A PRIVEX *schema* is a MySQL *database*. A *table* is `db.table`. A *principal* is an existing account `'user'@'host'`, or a MySQL 8 role. PRIVEX never creates accounts.

| PRIVEX privilege | MySQL | Scope |
|---|---|---|
| SELECT, INSERT, UPDATE, DELETE | same | `db.table` or `db.*` |
| CREATE | `CREATE` | `db.*` |
| ALTER | `ALTER` | `db.table` / `db.*` (**high risk**) |
| DROP | `DROP` | `db.table` / `db.*` (**high risk**) |
| EXECUTE | `EXECUTE` | `db.*` (routines) |
| ADMIN | **not supported**: needs `ALL PRIVILEGES … WITH GRANT OPTION`, `CREATE USER` or `SYSTEM_USER` | — |

**Connector account (least privilege):**
```sql
CREATE USER 'privex_connector'@'<privex-host>' IDENTIFIED BY '<secret>' REQUIRE SSL;
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, EXECUTE ON appdb.* TO 'privex_connector'@'<privex-host>' WITH GRANT OPTION;
-- read-only catalogue access for discovery and verification of other accounts' grants
GRANT SELECT ON mysql.user TO 'privex_connector'@'<privex-host>';
GRANT SELECT ON mysql.db TO 'privex_connector'@'<privex-host>';
GRANT SELECT ON mysql.tables_priv TO 'privex_connector'@'<privex-host>';
GRANT SELECT ON mysql.role_edges TO 'privex_connector'@'<privex-host>';
```
`test_connection` warns when the account has `SUPER`, `CREATE USER`, `SYSTEM_USER`, `GRANT OPTION` on `*.*` or `ALL PRIVILEGES`.

**Statements:** `GRANT SELECT, UPDATE ON \`appdb\`.\`orders\` TO 'analyst'@'%'` / `REVOKE … FROM …`. One statement per scope keeps each step atomic.

**Discovery:** `mysql.user` (accounts, with `Super_priv` etc.), `mysql.db` and `mysql.tables_priv` (direct grants), `mysql.role_edges` (role grants), and `information_schema.TABLES`. Sessions use `SET SESSION TRANSACTION READ ONLY` and `max_execution_time`.

**Verify:** read `mysql.tables_priv` / `mysql.db` for the exact account. For roles, also read `role_edges`. `SHOW GRANTS FOR … USING role` would show effective privileges, but needs more privileges, so effective-through-role results are documented as *not verified*.

**Caveats:**
- Accounts are host-qualified: the same user name with a different host is a different principal, so mapping must name the host exactly.
- Revoking at table level does not remove a database-level grant. Discovery must show this, and the plan must warn when a broader grant makes the revoke ineffective.

---

## Microsoft SQL Server 2019 / 2022

**Driver:** pyodbc with ODBC Driver 18. Identifiers are validated, confirmed in `sys.objects` / `sys.schemas` / `sys.database_principals`, then quoted with brackets (`]` doubled, the same as `QUOTENAME`).

**Model mapping.** Principals are *database users* and *database roles* in the target database. PRIVEX never touches server-level logins or server roles.

| PRIVEX privilege | SQL Server | Scope |
|---|---|---|
| SELECT, INSERT, UPDATE, DELETE | same | `OBJECT::[s].[t]` or `SCHEMA::[s]` |
| EXECUTE | `EXECUTE` | `SCHEMA::[s]` or procedure |
| CREATE | `CREATE TABLE` (database) **plus** `ALTER ON SCHEMA::[s]` | **high risk** |
| ALTER | `ALTER ON SCHEMA::[s]` / object | **high risk** |
| DROP | **not supported** as its own permission; it comes with `ALTER`/`CONTROL` | — |
| ADMIN | **not supported** (`CONTROL`, `db_owner`, `db_securityadmin`) | — |

**Connector account:** a contained database user, or a user mapped from a dedicated login. It receives exactly the grantable permissions `WITH GRANT OPTION`, per schema. Do **not** use `db_securityadmin`: it can grant itself more rights. `test_connection` warns about membership in `db_owner`, `db_securityadmin`, `sysadmin` or `securityadmin`, and about `CONTROL` permissions.

**Statements:** `GRANT SELECT ON OBJECT::[sales].[orders] TO [analyst]` / `REVOKE … FROM …`, inside `BEGIN TRAN … COMMIT`, so the operation is all-or-nothing. PRIVEX **never issues DENY**: DENY overrides grants and makes access hard to reason about. Discovery reports any existing DENY as a finding.

**Discovery:** `sys.database_principals`, `sys.database_permissions` (state G, W and D), `sys.database_role_members`, `sys.objects`, `sys.schemas`. Run with `SET LOCK_TIMEOUT` and a query timeout. On availability-group secondaries, use `ApplicationIntent=ReadOnly`.

**Verify:** read `sys.database_permissions` for the grantee and scope, and treat a DENY as "absent". `HAS_PERMS_BY_NAME` for another principal needs `EXECUTE AS USER`, which needs `IMPERSONATE`; that is deliberately not granted. Verification therefore checks direct grants plus role membership, and the result says so.

---

## Oracle Database 19c / 23ai

**Driver:** python-oracledb (thin mode). Identifiers are validated, checked in `ALL_OBJECTS` / `ALL_USERS`, and double-quoted. Unquoted Oracle names are stored in upper case, so lookups use the catalogue spelling.

**Model mapping.** A PRIVEX *schema* is an Oracle schema (user). A *table* is `"OWNER"."TABLE"`. Principals are database users or roles.

| PRIVEX privilege | Oracle object privilege | Notes |
|---|---|---|
| SELECT | `SELECT` (or `READ`, which cannot lock rows) | per object |
| INSERT, UPDATE, DELETE | same | per object |
| EXECUTE | `EXECUTE` | procedures, functions, packages |
| ALTER | `ALTER` | per table (**high risk**) |
| CREATE, DROP | **not supported**: system privileges (`CREATE ANY TABLE`, `DROP ANY TABLE`) are far too broad | — |
| ADMIN | **not supported** (`DBA`, `GRANT ANY …`) | — |

**Connector account:** each schema owner grants the object privileges PRIVEX may hand out to `PRIVEX_CONNECTOR` `WITH GRANT OPTION`. This only works for a *user*, not a role, which suits a dedicated connector user. **Do not** use `GRANT ANY OBJECT PRIVILEGE`: it covers every schema, including `SYS`-owned ones in some versions. `test_connection` warns about `DBA`, any `% ANY %` system privilege, and `SELECT_CATALOG_ROLE` if it is not needed.

**Schema-wide grants:**
- Before 23ai there is no `ON ALL TABLES IN SCHEMA`. The plan lists every table and generates one GRANT per table and privilege.
- 23ai schema privileges (`GRANT SELECT ANY TABLE ON SCHEMA s`) need a system privilege, so they are not used.

**Statements:** `GRANT SELECT, UPDATE ON "SALES"."ORDERS" TO "ANALYST"` / `REVOKE …`. They are DDL and commit implicitly, so the compensation rules above apply.

**Discovery and verify:** `ALL_TAB_PRIVS` shows grants where the connector is grantor, grantee or owner, which covers everything PRIVEX granted. `ALL_USERS` and `ALL_OBJECTS` give the inventory. Showing grants made by others needs `DBA_TAB_PRIVS` (`SELECT_CATALOG_ROLE`); that is an optional, documented trade-off.

**Caveats:**
- A revoke cascades: Oracle removes privileges the grantee passed on with GRANT OPTION.
- PRIVEX never grants `WITH GRANT OPTION`, so its own grants have no dependants.

---

## MongoDB 6 / 7

**Driver:** PyMongo. Commands are documents, not strings, so there is no injection through text. Database, collection, user and role names are still validated against a strict pattern and checked against `listCollections`, `usersInfo` and `rolesInfo`.

**Model mapping.**
- A PRIVEX *schema* has no equivalent and is unused. *database* is a MongoDB database, and *table* is a collection.
- Principals are users or roles, defined in an authentication database.
- Privileges are **actions on resources** `{db, collection}`.

| PRIVEX privilege | MongoDB actions |
|---|---|
| SELECT | `find` |
| INSERT | `insert` |
| UPDATE | `update` |
| DELETE | `remove` |
| CREATE | `createCollection`, `createIndex` (**high risk**) |
| DROP | `dropCollection`, `dropIndex` (**high risk**) |
| ALTER | `collMod` (**high risk**) |
| EXECUTE | **not applicable** |
| ADMIN | **not supported** (`userAdmin`, `dbAdmin`, `root`) |

**Mechanism:**
- MongoDB cannot grant one action on one collection directly to a user. The adapter creates one PRIVEX-owned role per grant, `privex_<grantId>`, holding exactly the privileges (`createRole`), and assigns it with `grantRolesToUser`.
- A revoke runs `revokeRolesFromUser`, then `dropRole`.
- Verify reads `usersInfo` with `showPrivileges: true` and `rolesInfo` for `privex_<grantId>`.

**Connector account: the hard part.** Creating and granting roles needs the `createRole`, `grantRole`, `revokeRole` and `dropRole` actions. With `grantRole` an account can grant any role on that database, including to itself, so MongoDB has **no least-privileged way** to delegate only these grants. Mitigations:
- scope the connector to a single target database (never `admin`, never `anyResource`);
- restrict network access to PRIVEX;
- enable MongoDB auditing of `authCheck`/role events;
- keep the connection read-only unless needed.

Until a reviewer accepts this, managed mode for MongoDB should stay disabled by policy.

**Transactions:** role and user commands are not transactional, so the compensation rules apply. Dropping the per-grant role is the inverse of creating it.

---

## Implementation checklist (per engine)

1. Adapter class implementing the protocol, registered in `ADAPTERS`. Change its `CAPABILITIES` entry to `implemented` only after step 4 passes.
2. An over-privileged-account check in `test_connection`, with warnings shown in the UI.
3. Compensation and the `partially_applied` status for the non-transactional engines, including the Alembic migration and a risk finding.
4. Integration tests against a real container (as `test_connectors.py` does for PostgreSQL), covering:
   - plan, approve, execute and verify for table and schema scope;
   - revoke;
   - refusal for superusers, unknown roles and the connector itself;
   - a failure part-way through that triggers compensation;
   - drift detection.

   Suggested images: `mysql:8.4`, `mcr.microsoft.com/mssql/server:2022-latest`, `gvenzl/oracle-free:23-slim`, `mongo:7`.
5. Update [DATABASE_ADAPTERS.md](DATABASE_ADAPTERS.md) and the capability matrix with the tested privilege list and the limitations found.
