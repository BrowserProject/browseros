#!/usr/bin/env bash
# Run on the Compose host during a maintenance window.
set -euo pipefail
umask 077
: "${BACKUP_KEY_FILE:?Set BACKUP_KEY_FILE to a passphrase file outside this directory}"
test -s "$BACKUP_KEY_FILE"
dest=${1:?Supply an output path}
test ! -e "$dest"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"; docker compose start db storage identity desktop proxy >/dev/null' EXIT
docker compose stop proxy desktop identity storage db
for service in db storage; do
 path=/data
 if [ "$service" = db ]; then path=/var/lib/postgresql/data; fi
 docker compose run --rm --no-deps -T --user root --entrypoint tar "$service" -C "$path" -cf - . > "$tmp/$service.tar"
done
tar -cf - .env infra/generated -C "$tmp" db.tar storage.tar | node tools/crypt.mjs encrypt > "$tmp/archive"
mv "$tmp/archive" "$dest"
