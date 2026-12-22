#!/usr/bin/env bash
# Run on the Compose host during a maintenance window.
set -euo pipefail
umask 077
fail() { echo "$1" >&2; exit 1; }
test $# -eq 1 || fail 'Aufruf: bash tools/backup.sh ZIELDATEI'
dest=$1
test -s "${BACKUP_KEY_FILE:-}" || fail 'BACKUP_KEY_FILE muss die Datei mit dem Schlüssel nennen, siehe docs/betrieb.md.'
test -f .env && test -d infra/generated || fail 'Hier ist keine Installation: .env und infra/generated fehlen.'
test ! -e "$dest" || fail "$dest gibt es schon."
tmp=$(mktemp -d)
stopped=
start() {
 test -z "$stopped" || docker compose start db storage identity desktop proxy > /dev/null || {
  echo 'Die Dienste sind noch angehalten. Bitte docker compose up -d ausführen.' >&2
  return 1
 }
 stopped=
}
trap 'code=$?; rm -rf "$tmp" "$dest.part"; start || code=1; exit $code' EXIT
# What can fail beforehand does not cost any downtime.
node tools/crypt.mjs encrypt < /dev/null > "$dest.part"
stopped=1
docker compose stop proxy desktop identity storage db
for service in db storage; do
 path=/data
 if [ "$service" = db ]; then path=/var/lib/postgresql/data; fi
 docker compose run --rm --no-deps -T --user root --entrypoint tar "$service" -C "$path" -cf - . > "$tmp/$service.tar"
done
start
# The final name appears only once the copy at its destination has been read back.
tar -cf - .env infra/generated -C "$tmp" db.tar storage.tar | node tools/crypt.mjs encrypt > "$dest.part"
sync
node tools/crypt.mjs decrypt "$dest.part" | tar -tf - > /dev/null
mv "$dest.part" "$dest"
echo "Gesichert: $dest"
