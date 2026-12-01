# PRIVEX database adapters

PRIVEX keeps **governance records** (grants, approvals, audit) separate from **changes to real databases**.
- Approving a request creates a PRIVEX grant only. Nothing in the target database changes.
- A permission change is applied only through a *connector operation*, which goes through explicit, separately audited steps:

```
generate + preview  →  approve (data owner or admin, never the requester)  →  execute (explicit confirmation)  →  verify (read back)
     planned                     approved / rejected                             executed / failed             verified / failed
```

## Capability matrix
| Engine | Status | Connection test | Discovery | Grant / revoke | Verify |
|---|---|---|---|---|---|
| PostgreSQL | **Implemented and integration-tested** against PostgreSQL 16 | ✔ | ✔ (read-only) | ✔ (SELECT, INSERT, UPDATE, DELETE on tables; EXECUTE on functions in a schema; CREATE on a schema) | ✔ |
| MySQL | [Designed](ADAPTER_DESIGNS.md), **not implemented** | — | — | — | — |
| SQL Server | [Designed](ADAPTER_DESIGNS.md), **not implemented** | — | — | — | — |
| Oracle | [Designed](ADAPTER_DESIGNS.md), **not implemented** | — | — | — | — |
| MongoDB | [Designed](ADAPTER_DESIGNS.md), **not implemented** | — | — | — | — |

Creating a connection for an unsupported engine is refused with HTTP 422. `GET /api/connectors/capabilities` returns this matrix with notes.

### PostgreSQL privileges that are not supported
PostgreSQL has no grantable equivalent for these, so plans list them as unsupported and do not execute them:
- **ALTER** and **DROP**: both require table ownership.
- **ADMIN**: superuser or ownership, which a least-privileged connector must not hand out.

## Security model
- **Least-privileged connector account.** Create a login role (`NOSUPERUSER NOCREATEDB NOCREATEROLE`) that holds exactly the privileges PRIVEX may hand out, `WITH GRANT OPTION`. See `deploy/target-pg-init.sql`. A connection test warns if the account is a superuser or can create roles.
- **Secrets encrypted at rest.** The password is stored with Fernet (AES-128-CBC with HMAC-SHA256) using `PRIVEX_DATA_ENCRYPTION_KEY`. Keys can be rotated: comma-separate keys, and the first one encrypts. The secret is write-only in the API and never logged or audited.
- **Read-only by default.**
  - Connections start in `read_only` mode, where test and discovery work but execution is refused.
  - An administrator must switch a connection to `managed`, and that change is audited.
  - Discovery and verification run in `READ ONLY` transactions with a 10-second statement timeout.
- **No arbitrary SQL.**
  - Statements are composed with `psycopg.sql`, so identifiers are quoted by the driver.
  - Identifiers must match `^[A-Za-z_][A-Za-z0-9_$]{0,62}$` and exist in the target catalogue: role, schema and table.
  - PRIVEX refuses to target superuser roles, `PUBLIC` or its own connector account, and never creates roles.
- **All or nothing.** All statements of an operation run in one transaction; on error everything is rolled back and the operation is marked `failed` with the error.
- **Verification.** After execution, privileges are read back with `has_table_privilege` and `has_schema_privilege`. An operation is `verified` only if every expected privilege is present (grant) or absent (revoke). `POST /api/connector-operations/{id}/verify` re-checks later to detect drift.
- **High-risk operations** (schema- or database-wide scope, or DELETE, CREATE or EXECUTE) require typing `EXECUTE <id>` in addition to the confirmation flag.

## Limitations
- Schema-wide grants cover tables that exist when executed. `ALTER DEFAULT PRIVILEGES` is not issued, so future tables are not covered.
- Revocation leaves `USAGE` on the schema in place, because other grants may depend on it.
- PRIVEX principals are mapped to target roles manually, by choosing the target role when planning. There is no automatic identity mapping.
- The other engines are designs only. [ADAPTER_DESIGNS.md](ADAPTER_DESIGNS.md) covers the privilege mapping, least-privileged connector accounts, statements, verification queries and the compensation needed where GRANT is not transactional (MySQL, Oracle, MongoDB). Nothing for these engines is implemented or tested, and `test_adapter_designs.py` fails if the matrix claims otherwise.

## Trying it locally
```bash
docker compose --profile connectors up -d target-pg
```
Set the connector password, using `TARGET_PG_CONNECTOR_PASSWORD` from `.env`:
```bash
docker compose exec target-pg psql -U target_admin -d analytics -c "ALTER ROLE privex_connector PASSWORD '<value from .env>'"
```
Then, as a governance administrator, add the connection in **DB Connectors → Add connection** (or call `POST /api/connectors`) with:
- `database_id`: `DB06` (the demo's analytics warehouse, a PostgreSQL database)
- host `127.0.0.1`, port `5433` when the API runs on the host, or host `target-pg`, port `5432` when it runs in Docker Compose. Use **Edit target** to re-point an existing connection; this resets it to untested and read-only.
- `dbname` `analytics`, username `privex_connector`

Integration tests (`backend/tests/test_connectors.py`) run against this container and are skipped with a reason when it is not running.
