import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
/** Stands in for Docker: the volumes are directories, and it writes down what was stopped and started. */
const docker = `#!/usr/bin/env bash
set -e
root=$(dirname "$0")/..
all="$*"
case "$all" in
 *" stop "*) echo stop >> "$root/log" ;;
 *" start "*) echo start >> "$root/log" ;;
 *" config "*) echo '{"volumes":{"postgres":{"name":"x_postgres"},"objects":{"name":"x_objects"}}}' ;;
 *"--entrypoint tar db "*) tar -C "$root/postgres" -cf - . ;;
 *"--entrypoint tar storage "*) tar -C "$root/objects" -cf - . ;;
 *"--entrypoint sh db "*)
  test ! -e .env || { echo 'configuration too early' >&2; exit 1; }
  if [ -e "$root/break" ]; then case "$all" in *"/objects -xf"*) echo half > "$root/objects/half"; rm "$root/break"; exit 1 ;; esac; fi
  code=\${!#}
  code=\${code//\\/var\\/lib\\/postgresql\\/data/$root/postgres}
  sh -ec "\${code//\\/objects/$root/objects}" ;;
 *) echo "unexpected: $all" >&2; exit 1 ;;
esac`
async function place(t: test.TestContext) {
  const root = await mkdtemp(tmpdir() + '/bos-backup-'),
    app = root + '/app'
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const name of ['bin', 'postgres', 'objects', 'app/infra/generated'])
    await mkdir(root + '/' + name, { recursive: true })
  await cp('tools', app + '/tools', { recursive: true })
  await writeFile(root + '/bin/docker', docker)
  await chmod(root + '/bin/docker', 0o755)
  await writeFile(root + '/key', 'k'.repeat(48))
  await writeFile(app + '/.env', 'DOMAIN=x')
  await writeFile(app + '/infra/generated/s3.json', '{}')
  await writeFile(root + '/postgres/data', 'Datenbank')
  await writeFile(root + '/objects/data', 'Dateien')
  const run = (script: string, file: string, before = '') =>
    spawnSync('bash', ['-c', before + 'exec bash tools/' + script + '.sh "$0"', file], {
      cwd: app,
      encoding: 'utf8',
      env: { ...process.env, PATH: root + '/bin:' + process.env.PATH, BACKUP_KEY_FILE: root + '/key' },
    })
  async function clear() {
    for (const path of ['app/.env', 'app/infra/generated', 'postgres', 'objects'])
      await rm(root + '/' + path, { recursive: true, force: true })
    for (const name of ['postgres', 'objects']) await mkdir(root + '/' + name)
  }
  return { root, app, run, clear }
}
test('Eine Sicherung hat ihren Namen erst, wenn sie vollständig am Ziel liegt', async (t) => {
  const { root, app, run } = await place(t),
    file = root + '/sicherung.bos'
  await writeFile(root + '/objects/data', 'x'.repeat(300000))
  // The archive no longer fits, the parts just do.
  const full = run('backup', file, 'ulimit -f 310; ')
  assert.notEqual(full.status, 0)
  assert.deepEqual(
    (await readdir(root)).filter((name) => name.startsWith('sicherung')),
    [],
  )
  assert.equal(await readFile(root + '/log', 'utf8'), 'stop\nstart\n', 'die Dienste laufen wieder')
  await rm(root + '/log')
  assert.notEqual(run('backup', root + '/fehlt/sicherung.bos').status, 0)
  assert.equal(existsSync(root + '/log'), false, 'dafür wird nichts angehalten')
  const done = run('backup', file)
  assert.equal(done.status, 0, done.stderr)
  assert.match(run('backup', file).stderr, /gibt es schon/)
  assert.equal(existsSync(app + '/.env'), true)
})
test('Eine abgebrochene Wiederherstellung hinterlässt keine halbe Installation', async (t) => {
  const { root, app, run, clear } = await place(t),
    file = root + '/sicherung.bos'
  assert.equal(run('backup', file).status, 0)
  assert.match(run('restore', file).stderr, /gibt es schon/)
  await clear()
  await writeFile(root + '/break', '')
  const broken = run('restore', file)
  assert.notEqual(broken.status, 0)
  assert.match(broken.stderr, /wieder leer/)
  assert.deepEqual([await readdir(root + '/postgres'), await readdir(root + '/objects')], [[], []])
  assert.equal(existsSync(app + '/.env') || existsSync(app + '/infra/generated'), false)
  // Left behind by one that had no chance to clean up
  await writeFile(root + '/postgres/rest', '')
  assert.match(run('restore', file).stderr, /docker volume rm x_postgres x_objects/)
  await rm(root + '/postgres/rest')
  const done = run('restore', file)
  assert.equal(done.status, 0, done.stderr)
  assert.equal(await readFile(root + '/objects/data', 'utf8'), 'Dateien')
  assert.equal(await readFile(app + '/.env', 'utf8'), 'DOMAIN=x')
  await clear()
  await writeFile(root + '/key', 'f'.repeat(48))
  assert.match(run('restore', file).stderr, /anderen Schlüssel/)
})
