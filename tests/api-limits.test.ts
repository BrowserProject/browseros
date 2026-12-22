import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { unzipSync, zipSync } from 'fflate'
import { bodies, limiter } from '../apps/api/limit.ts'
import { inspect } from '../apps/api/store.ts'
import type { Session } from '../apps/api/auth.ts'
import { posts, raw, sleep, start, upload } from './api-help.ts'
const large = 16 * 1048576
const within = <T>(job: Promise<T>, ms = 4000) => Promise.race([job, sleep(ms).then(() => 'keine Antwort')])
/** Delays what the database answers, like one on another machine. SQLite answers within the same tick. */
function slow({ server }: { server: { db: { get: Function } } }, ms: number) {
  const { get } = server.db
  server.db.get = async (...a: unknown[]) => {
    await sleep(ms)
    return get(...a)
  }
  return () => (server.db.get = get)
}
test('Abgebrochene Uploads und Ströme geben Speicher und Plätze zurück', async (t) => {
  const s = await start(t),
    port = await s.listen()
  const a = await s.guest(),
    b = await s.guest()
  const fast = slow(s, 40)
  for (let i = 0; i < 8; i++) {
    const { req, answer } = raw(port, '/api/v1/action', upload(a.cookie, large), 10)
    await sleep(15)
    req.destroy()
    await answer
  }
  for (const path of ['events', 'state?since=x&wait=20'])
    for (let i = 0; i < 4; i++) {
      const { req, answer } = raw(port, '/api/v1/' + path, { cookie: b.cookie })
      req.end()
      await sleep(15)
      req.destroy()
      await answer
    }
  await sleep(200)
  fast()
  assert.equal(s.server.updates.count(), 0, 'niemand hört mehr zu')
  for (const user of [b, a])
    assert.equal(await within(raw(port, '/api/v1/action', upload(user.cookie, large)).answer), 200)
})
test('Wer die Verbindung schließt, dessen Änderung erreicht trotzdem die anderen Geräte', async (t) => {
  const s = await start(t),
    port = await s.listen(),
    user = await s.guest()
  const { revision } = await user.state()
  const other = user.get('state?wait=20&since=' + revision)
  await sleep(50)
  const db = s.server.db as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>
  for (const name of ['exclusive', 'change']) {
    const run = db[name]
    db[name] = async (...a) => {
      await sleep(80)
      return run(...a)
    }
  }
  const body = JSON.stringify({ type: 'settings', patch: { left: true } })
  const { req } = raw(
    port,
    '/api/v1/action',
    {
      cookie: user.cookie,
      'content-type': 'application/json',
      'content-length': body.length,
      'x-request-id': crypto.randomUUID(),
    },
    0,
  )
  req.end(body)
  await sleep(40)
  req.destroy()
  const answer = await within(other)
  assert.ok(typeof answer !== 'string', 'Gerät wurde nicht benachrichtigt')
  assert.equal(answer.json().settings.left, true)
})
test('Ein Konto kann den Speicher für Uploads weder umgehen noch belegen', async (t) => {
  const s = await start(t),
    port = await s.listen()
  const a = await s.guest(),
    b = await s.guest()
  // Announced but not sent, in every spelling of the type
  const held = ['application/octet-stream', 'Application/Octet-Stream', ' APPLICATION/OCTET-STREAM;x=1'].map(
    (type) => raw(port, '/api/v1/action', upload(a.cookie, large, type), 10),
  )
  const first = await within(Promise.race(held.map((h) => h.answer)))
  assert.equal(first, 429, 'zwei von dreien belegen den Anteil eines Kontos')
  assert.equal(await within(raw(port, '/api/v1/action', upload(b.cookie, large)).answer), 200)
  assert.equal(await within(raw(port, '/api/v1/action', upload(b.cookie, 1000)).answer), 200)
  const chunked = await fetch('http://127.0.0.1:' + port + '/api/v1/action', {
    method: 'POST',
    headers: { ...posts, cookie: b.cookie, 'content-type': 'application/json' },
    body: new Blob(['{}']).stream(),
    duplex: 'half',
  } as RequestInit)
  assert.equal(chunked.status, 411)
  for (const h of held) h.req.destroy()
})
test('Kriechende Uploads weichen, sobald andere warten', async (t) => {
  const { createServer } = await import('node:http')
  const memory = bodies(65536, 300),
    ended: string[] = []
  const server = createServer(async (req, res) => {
    const user = String(req.headers['x-user'])
    res.on('close', () => ended.push(user))
    await memory.reserve(user, large, true, req, res).then(
      () => req.resume().on('end', () => res.end()),
      () => {},
    )
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => {
    memory.stop()
    server.closeAllConnections()
    server.close()
  })
  const { port } = server.address() as import('node:net').AddressInfo
  const send = (user: string, bytes?: number) =>
    raw(port, '/', { 'content-length': large, 'x-user': user }, bytes)
  const slow = [send('a', 10), send('a', 10), send('b', 10)]
  await sleep(1500)
  assert.deepEqual(ended, [], 'allein darf eine Verbindung langsam sein')
  assert.equal(await within(send('c').answer), 200)
  assert.ok(ended.length >= 2)
  for (const { req } of slow) req.destroy()
})
test('Schreibweisen der Adresse umgehen weder Limit noch Regeln', async (t) => {
  const s = await start(t, { RATE_ADDRESS: '20' })
  const status = async (url: string) =>
    (await s.server.app.inject({ url, headers: { 'x-forwarded-for': '10.1.1.1' } })).statusCode
  for (let i = 0; i < 20; i++) await status('/api/v1/config')
  for (const url of ['/api/v1/config', '/%61pi/v1/config', '/api/%76%31/config'])
    assert.equal(await status(url), 429, url)
  assert.equal(await status('/health'), 200)
  // Also without a valid session, and before the database is asked
  const post = (ip: string) =>
    s.server.app.inject({
      method: 'POST',
      url: '/api/v1/action',
      headers: { ...posts, 'x-forwarded-for': ip, 'x-request-id': crypto.randomUUID() },
      payload: {},
    })
  for (let i = 0; i < 20; i++) assert.equal((await post('10.1.1.2')).statusCode, 401)
  assert.equal((await post('10.1.1.2')).statusCode, 429)
  const r = await s.server.app.inject('/%61pi/v1/config')
  assert.equal(r.headers['cache-control'], 'no-store')
})
test('Browser-Cache wird beim Wechsel und beim Ende der Sitzung geleert', async (t) => {
  const s = await start(t),
    user = await s.guest(),
    { sessions } = await user.state()
  const sign = (cookie?: string) =>
    s.server.app.inject({
      method: 'POST',
      url: '/api/v1/session',
      headers: { ...posts, ...(cookie && { cookie }) },
      payload: { type: 'guest' },
    })
  assert.equal((await sign(user.cookie)).headers['clear-site-data'], '"cache"')
  assert.equal((await sign()).headers['clear-site-data'], undefined, 'der Desktop selbst bleibt im Cache')
  const next = await s.guest(),
    { sessions: own } = await next.state()
  assert.equal(sessions.length, 1)
  await s.server.db.remove('session', own[0].id)
  const ended = await next.get('state')
  assert.equal(ended.statusCode, 401)
  assert.equal(ended.headers['clear-site-data'], '"cache"')
  assert.equal((await s.server.app.inject('/api/v1/state')).headers['clear-site-data'], undefined)
})
test('Sitzungen eines Kontos sind begrenzt, Prüfer ohne Eintrag gibt es nicht', async (t) => {
  const s = await start(t, { REVIEWERS: ' , ' })
  assert.equal((await (await s.guest()).state()).review, false)
  const payload = { type: 'register', name: 'viele', password: 'langes-passwort' }
  const sign = (type: string, n: number) =>
    s.server.app.inject({
      method: 'POST',
      url: '/api/v1/session',
      headers: { ...posts, 'x-forwarded-for': '10.3.0.' + n },
      payload: { ...payload, type },
    })
  const id = String((await sign('register', 1)).headers['set-cookie'])
    .split('=')[1]
    .split('.')[0]
  await Promise.all(
    Array.from({ length: 60 }, (_, i) =>
      s.server.db.insert('session', id + '.alt' + i, {
        id: id + '.alt' + i,
        expires: Date.now() + 600_000 + i,
      } as Session),
    ),
  )
  const last = String((await sign('login', 2)).headers['set-cookie']).split(';')[0]
  const state = await s.server.app.inject({ url: '/api/v1/state', headers: { cookie: last } })
  assert.equal(state.json().sessions.length, 50)
})
test('Große Antworten zählen mehrfach gegen das Limit des Kontos', async (t) => {
  const seen = limiter(10, 60)
  t.after(seen.stop)
  seen.hit('a', 9)
  seen.check('a')
  seen.hit('a')
  assert.throws(() => seen.check('a'), /Zu viele Anfragen/)
  seen.check('b')
  const s = await start(t, { RATE_ACCOUNT: '30' }),
    user = await s.guest()
  const { id } = (
    await user.write({ type: 'write', name: 'v', parent: 'videos' }, Buffer.alloc(large))
  ).json()
  const answers = []
  for (let i = 0; i < 5; i++) answers.push((await user.get('file/' + id)).statusCode)
  // 9 for the upload, then 9 for each download
  assert.deepEqual(answers, [200, 200, 200, 429, 429])
})
test('Die Paketprüfung nennt den Grund, auch gebündelt wie im Abbild', async (t) => {
  const files = unzipSync(await readFile('dist/notes.bosapp'))
  const { 'manifest.json': _, ...rest } = files
  const without = Buffer.from(zipSync(rest))
  await assert.rejects(inspect(without), { message: 'Manifest fehlt', statusCode: 400 })
  if (process.env.REVIEWER) return
  const dir = await mkdtemp(tmpdir() + '/bos-bundle-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { build } = await import('rolldown')
  const file = dir + '/inspect.mjs'
  await build({
    input: 'apps/reviewer/inspect.mjs',
    platform: 'node',
    output: { file, format: 'esm', codeSplitting: false },
  })
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `import { inspect } from './apps/api/store.ts'
      import { readFileSync } from 'node:fs'
      await inspect(readFileSync(0)).catch((e) => console.log(e.message))`,
    ],
    { env: { ...process.env, REVIEWER: file }, input: without },
  )
  assert.equal(run.stdout.toString().trim(), 'Manifest fehlt', run.stderr.toString())
})
