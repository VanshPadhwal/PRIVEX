#!/usr/bin/env sh
# PRIVEX database backup for the Docker Compose deployment.
#
#   deploy/backup.sh [backup-dir]          (default: ./backups)
#
# Writes a compressed custom-format dump (pg_restore-compatible) named privex-<UTC timestamp>.dump,
# checks that it is readable, and prints its SHA-256. Credentials come from .env, never arguments.
# The encryption key (PRIVEX_DATA_ENCRYPTION_KEY) is NOT in the dump: back it up separately, or
# connector secrets become unrecoverable.
set -eu

cd "$(dirname "$0")/.."
[ -f .env ] || { echo "missing .env" >&2; exit 1; }
set -a; . ./.env; set +a

dir="${1:-backups}"
mkdir -p "$dir"
chmod 700 "$dir"
file="$dir/privex-$(date -u +%Y%m%dT%H%M%SZ).dump"

umask 077
docker compose exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner > "$file"
# A dump that pg_restore can list is structurally complete.
docker compose exec -T db pg_restore --list < "$file" > /dev/null
echo "backup: $file ($(wc -c < "$file") bytes)"
if command -v sha256sum > /dev/null; then sha256sum "$file"; fi
