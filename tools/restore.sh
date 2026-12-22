#!/usr/bin/env bash
set -euo pipefail
umask 077
fail() { echo "$1" >&2; exit 1; }
test $# -eq 1 && test -s "$1" || fail 'Aufruf: bash tools/restore.sh SICHERUNG'
test -s "${BACKUP_KEY_FILE:-}" || fail 'BACKUP_KEY_FILE muss die Datei mit dem Schlüssel nennen, siehe docs/betrieb.md.'
for name in .env infra/generated; do
 test ! -e "$name" || fail "$name gibt es schon. Eine Sicherung lässt sich nur in eine leere Installation zurückspielen."
done
tmp=$(mktemp -d)
loading=
# The configuration stays in the temporary directory until everything is there, so nobody starts half of it.
compose() { docker compose --project-directory . --env-file "$tmp/.env" -f compose.yaml -f infra/restore.yaml "$@"; }
inside() { compose run --rm --no-deps -T --user root --entrypoint sh db -ec "$@"; }
clean() {
 code=$?
 if [ -n "$loading" ]; then
  rm -rf .env infra/generated
  if inside 'find /var/lib/postgresql/data /objects -mindepth 1 -delete' < /dev/null; then
   echo 'Abgebrochen. Die Installation ist wieder leer, ein neuer Versuch ist möglich.' >&2
  else
   echo "Abgebrochen. Vor einem neuen Versuch: docker volume rm $volumes" >&2
  fi
 fi
 rm -rf "$tmp"
 exit $code
}
trap clean EXIT
node tools/crypt.mjs decrypt "$1" > "$tmp/archive"
tar -C "$tmp" -xf "$tmp/archive"
rm "$tmp/archive"
volumes=$(compose config --format json | node -e '
 const { volumes } = JSON.parse(require("node:fs").readFileSync(0))
 console.log(volumes.postgres.name, volumes.objects.name)')
inside 'test -z "$(find /var/lib/postgresql/data /objects -mindepth 1 ! -type d -print -quit)"' < /dev/null ||
 fail "Die Volumes sind nicht leer. Wenn sie von einem abgebrochenen Versuch stammen: docker volume rm $volumes"
loading=1
inside 'tar -C /var/lib/postgresql/data -xf -' < "$tmp/db.tar"
inside 'tar -C /objects -xf -' < "$tmp/storage.tar"
chmod 644 "$tmp"/infra/generated/*.json
mv "$tmp/infra/generated" infra/generated
mv "$tmp/.env" .env
loading=
echo 'Zurückgespielt. Konfiguration prüfen, danach docker compose up -d --build ausführen.'
