#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${BACKUP_KEY_FILE:?Set BACKUP_KEY_FILE}"
test ! -e .env && test ! -e infra/generated || { echo "Restore into an empty installation" >&2;exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
node tools/crypt.mjs decrypt "$1" > "$tmp/archive"
tar -C "$tmp" -xf "$tmp/archive"
mv "$tmp/.env" .env
mv "$tmp/infra/generated" infra/
chmod 644 infra/generated/*.json
for service in db storage; do
 path=/data
 if [ "$service" = db ]; then path=/var/lib/postgresql/data; fi
 docker compose run --rm --no-deps -T --user root --entrypoint sh "$service" -ec 'cd "$1"; test -z "$(find . -mindepth 1 ! -type d -print -quit)"; tar -xf -' sh "$path" < "$tmp/$service.tar"
done
echo "Volumes restored. Verify configuration before starting Compose."
