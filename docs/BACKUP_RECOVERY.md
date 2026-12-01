# Backup and recovery

PRIVEX keeps all governance state in its own PostgreSQL database: people, grants, requests, findings, connector settings, sessions and the hash-chained audit trail. Browsers hold nothing that needs backing up.

## What to back up

| Item | Where | Why |
|---|---|---|
| PRIVEX database | `db` service, volume `pgdata` | All governance data and the audit trail |
| `PRIVEX_DATA_ENCRYPTION_KEY` | `.env` / your secret store | Decrypts stored connector secrets. It is **not** in the database dump; without it the connector passwords must be re-entered. |
| `.env` (other secrets) | your secret store | Database password and settings needed to start the stack |
| Audit head hash | output of `privex verify-audit` / Settings → *Verify audit hash chain* | Store it outside PRIVEX to detect a rewritten chain later (see "Audit integrity") |

Keep the dump and the encryption key **in separate places**. Together they expose the connector credentials.

## Taking a backup

On the Docker host, from the repository root:
```sh
deploy/backup.sh /secure/backups/privex
```
The script:
- reads the database credentials from `.env`;
- writes a compressed `pg_dump` custom-format file `privex-<UTC timestamp>.dump`, readable only by its owner;
- checks that `pg_restore` can read the dump;
- prints the file's SHA-256.

`pg_dump` takes a consistent snapshot while PRIVEX keeps running.

Without the script (for example from PowerShell):
```powershell
docker compose exec -T db pg_dump -U privex -d privex --format=custom --no-owner > privex.dump
```

**Schedule:** run it at least daily (cron or a systemd timer, or Task Scheduler on Windows), copy the files off the host, and keep several generations, for example 7 daily, 4 weekly and 12 monthly. `backups/` is git-ignored.

For a lower recovery point than daily, use PostgreSQL continuous archiving (WAL archiving / point-in-time recovery) with a tool such as pgBackRest. That is outside this repository.

## Restoring

1. Stop the API so nothing writes during the restore:
   ```sh
   docker compose stop api web
   ```
2. Restore into a **new, empty** database, then switch to it. This keeps the old copy until you have verified the new one.
   ```sh
   docker compose exec -T db psql -U privex -d postgres -c "CREATE DATABASE privex_restored"
   docker compose exec -T db pg_restore -U privex -d privex_restored --no-owner --no-privileges --exit-on-error < privex-20261201T024444Z.dump
   ```
   `--no-privileges` skips the dump's GRANTs to `privex_app`: that role may not exist on the target server, and the API re-grants it on start.
3. Verify the restored copy *before* using it:
   ```sh
   cd backend
   PRIVEX_DATABASE_URL=postgresql+psycopg://privex:<password>@127.0.0.1:5432/privex_restored uv run privex verify-audit
   ```
   Expect `OK: <n> events verified`. Compare the head hash with the copy you stored externally.
4. Swap the databases (rename the old one away and the restored one into place), then start the stack again:
   ```sh
   docker compose exec -T db psql -U privex -d postgres -c "ALTER DATABASE privex RENAME TO privex_before_restore" -c "ALTER DATABASE privex_restored RENAME TO privex"
   docker compose up -d
   ```
   On start the API runs `alembic upgrade head` and `privex grant-app-role`. A dump from an older release is migrated forward, and the runtime role `privex_app` is re-granted on the restored tables. Roles are cluster-wide and are not part of a database dump. `/api/health/ready` reports `ok` only once the schema is current.
5. Make sure `PRIVEX_DATA_ENCRYPTION_KEY` is the key that was in use when the dump was taken. If it was rotated since, list the old key after the new one (comma-separated) so both decrypt.
6. When everything works, drop `privex_before_restore`.

**Tested procedure, second run (1 Dec 2026, Docker deployment with the `privex_app` runtime role):**
- `deploy/backup.sh` produced a dump containing 67 ACL entries for `privex_app`;
- the restore into a scratch database with `--no-owner --no-privileges --exit-on-error` reported no errors;
- `privex verify-audit` (run in the API container against the restored copy): `OK: 173 events verified`.

**Tested procedure, first run (1 Dec 2026, dev stack):**
- dump of the live development database: 176 KB;
- `pg_restore` into a scratch database with `--exit-on-error`: no errors;
- migration revision and row counts matched;
- `privex verify-audit` on the restored copy: `OK: 43 events verified`;
- the append-only trigger was present after restore: an `UPDATE audit_events` was rejected.

## What a restore does to sessions and time-bound access
- Sessions are restored as they were at dump time. Revoke all sessions after a restore if the backup is old or a compromise is suspected: Settings → *Sign out everywhere* for yourself, or `POST /api/admin/accounts/{id}/revoke-sessions` for others.
- Grants that expired *after* the dump was taken are active again in the restored data until the next run of the expiry job, at most `PRIVEX_JOB_INTERVAL_SECONDS` later. The job expires them and writes audit events.
- Target databases are **not** rolled back. A connector operation executed after the backup still exists in the target database, but not in PRIVEX. Re-run discovery on each connection and compare it with PRIVEX's grants.

## Audit integrity
The audit trail is append-only (a database trigger rejects UPDATE, DELETE and TRUNCATE) and hash-chained: every event's hash covers the previous hash. `privex verify-audit` recomputes the chain.

This is **tamper-evident, not tamper-proof**. Someone with full control of the database could drop the trigger and rewrite and re-hash the whole chain. To detect that, export the head hash regularly to a system PRIVEX administrators cannot change, such as a ticket, a WORM bucket or a signed log, and compare it after restores and during audits.

## Disaster-recovery checklist
- [ ] Dumps copied off-host daily, retention as above
- [ ] Encryption key and `.env` in a secret store, separately from the dumps
- [ ] A restore tested at least quarterly, following the steps above, with `verify-audit`
- [ ] Head hash exported after each test and periodically
- [ ] After a real restore: revoke sessions, run discovery on connectors, review findings
