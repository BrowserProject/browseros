import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import Fastify from 'fastify'
import { unzipSync, zipSync } from 'fflate'
import { build } from '../apps/api/server.ts'
import { inspect } from '../apps/api/store.ts'
import { connect, hash } from '../apps/api/db.ts'
import { assets } from '../apps/api/static.ts'
import { budget } from '../apps/api/limit.ts'
import { schema } from './api-help.ts'
import type { Action, State } from '../packages/contracts/index.ts'
import type { Session } from '../apps/api/auth.ts'
const origin = 'http://localhost:5173',
  posts = { origin, 'x-browseros': '1' }
let root: string, server: Awaited<ReturnType<typeof build>>
before(async () => {
  root = await mkdtemp(tmpdir() + '/bos-server-')
  const DATABASE_URL = await schema()
  server = await build({
    DATABASE_URL,
    DATA_DIR: root + '/data',
    ENGINE: 'off',
    QUOTA_MB: '1',
    TRUST_PROXY: 'true',
  })
})
after(async () => {
  await server.close()
  await rm(root, { recursive: true, force: true })
})
let address = 0
async function guest() {
  const r = await server.app.inject({
    method: 'POST',
    url: '/api/v1/session',
    headers: { ...posts, 'x-forwarded-for': '10.0.0.' + ++address },
    payload: { type: 'guest' },
  })
  const cookie = String(r.headers['set-cookie']).split(';')[0]
  const get = (path: string, headers = {}) =>
    server.app.inject({ url: '/api/v1/' + path, headers: { cookie, ...headers } })
  const act = (cmd: Action, headers = {}) =>
    server.app.inject({
      method: 'POST',
      url: '/api/v1/action',
      headers: { cookie, ...posts, 'x-request-id': crypto.randomUUID(), ...headers },
      payload: cmd,
    })
  const write = (cmd: Action, body: Buffer, op: string = crypto.randomUUID()) =>
    server.app.inject({
      method: 'POST',
      url: '/api/v1/action',
      headers: {
        cookie,
        ...posts,
        'x-request-id': op,
        'x-command': encodeURIComponent(JSON.stringify(cmd)),
        'content-type': 'application/octet-stream',
      },
      payload: body,
    })
  const state = async () => (await get('state')).json<State>()
  return { cookie, get, act, write, state }
}
test('Statische Dateien: vorkomprimiert, dauerhaft im Cache und ohne Ratenlimit', async (t) => {
  const dir = root + '/site',
    app = Fastify()
  t.after(() => app.close())
  await mkdir(dir + '/assets', { recursive: true })
  const script = 'export const a = 1\n'.repeat(200)
  await writeFile(dir + '/index.html', '<!doctype html>eins')
  await writeFile(dir + '/assets/main-abc.js', script)
  await writeFile(dir + '/assets/main-abc.js.br', brotliCompressSync(script))
  await assets(app, dir)
  const packed = await app.inject({ url: '/assets/main-abc.js', headers: { 'accept-encoding': 'gzip, br' } })
  assert.equal(packed.headers['content-encoding'], 'br')
  assert.equal(packed.headers['cache-control'], 'public, max-age=31536000, immutable')
  assert.equal(packed.headers.vary, 'Accept-Encoding')
  assert.equal(brotliDecompressSync(packed.rawPayload).toString(), script)
  const plain = await app.inject({ url: '/assets/main-abc.js', headers: { 'accept-encoding': 'br;q=0' } })
  assert.equal(plain.headers['content-encoding'], undefined)
  assert.equal(plain.body, script)
  const page = await app.inject('/')
  assert.equal(page.headers['cache-control'], 'no-cache')
  const etag = String(page.headers.etag)
  assert.equal((await app.inject({ url: '/', headers: { 'if-none-match': etag } })).statusCode, 304)
  await writeFile(dir + '/index.html', '<!doctype html>zwei')
  await utimes(dir + '/index.html', new Date(), new Date(Date.now() + 5000))
  assert.match((await app.inject({ url: '/', headers: { 'if-none-match': etag } })).body, /zwei/)
  for (const url of ['/assets/main-abc.js.br', '/assets/fehlt.js', '/../data/os.sqlite'])
    assert.equal((await app.inject(url)).statusCode, 404)
})
test('Zustand: nur Geändertes, komprimiert, Antwort auf Aktionen enthält ihn', async () => {
  const user = await guest(),
    full = await user.state()
  const same = await user.get('state?since=' + full.revision)
  assert.deepEqual(Object.keys(same.json()).sort(), ['rev', 'revision'])
  const answer = await user.act({ type: 'settings', patch: { left: true } }, { 'x-since': full.revision! })
  assert.equal(answer.headers['content-type'], 'application/json; charset=utf-8')
  const delta = answer.json().state as State
  assert.deepEqual(Object.keys(delta).sort(), ['rev', 'revision', 'settings'])
  assert.deepEqual({ ...full, ...delta }, await user.state())
  assert.equal(JSON.stringify(full).includes('"hash":""'), false)
  const packed = await user.get('state', { 'accept-encoding': 'br' })
  assert.equal(packed.headers['content-encoding'], 'br')
  assert.deepEqual(JSON.parse(brotliDecompressSync(packed.rawPayload).toString()), await user.state())
})
test('Wiederholte Anfragen wirken einmal, auch gleichzeitig', async () => {
  const user = await guest(),
    op = crypto.randomUUID()
  const same = () => user.write({ type: 'write', name: 'a.txt', parent: 'documents' }, Buffer.from('x'), op)
  const answers = await Promise.all([same(), same(), same()])
  answers.push(await same())
  assert.equal(new Set(answers.map((r) => r.json().id)).size, 1, answers.map((r) => r.body).join())
  assert.equal((await user.state()).items.filter((i) => !i.folder).length, 1)
  const many = await Promise.all(
    Array.from({ length: 60 }, (_, i) =>
      user.act({ type: 'create', name: 'n' + i, parent: 'documents', folder: true }),
    ),
  )
  assert.ok(
    many.every((r) => r.statusCode === 200),
    'Gleichzeitige Änderungen eines Kontos warten aufeinander',
  )
  const account = (await server.db.get<object>('account', (await user.state()).id))!
  assert.equal('ops' in account, false)
})
test('Dateien: Bereiche, Prüfsumme im Cache und passender Typ', async () => {
  const user = await guest(),
    bytes = Buffer.from('0123456789')
  const { id } = (await user.write({ type: 'write', name: 'Ton.mp3', parent: 'music' }, bytes)).json()
  const all = await user.get('file/' + id)
  assert.equal(all.body, '0123456789')
  assert.equal(all.headers['content-type'], 'audio/mpeg')
  assert.equal(all.headers['cache-control'], 'private, no-cache')
  const shown = (await user.state()).items.find((i) => i.id === id)!.hash
  const named = await user.get('file/' + id + '?rev=2&v=' + shown)
  assert.match(String(named.headers['cache-control']), /immutable/)
  assert.equal(named.headers.vary, 'Cookie')
  for (const path of ['?rev=2', '?rev=2&v='])
    assert.equal((await user.get('file/' + id + path)).headers['cache-control'], 'private, max-age=60')
  // The number came back after a restore, the content is another one.
  assert.equal((await user.get('file/' + id + '?rev=2&v=0123456789abcdef')).statusCode, 404)
  const etag = String(all.headers.etag)
  assert.equal((await user.get('file/' + id, { 'if-none-match': etag })).statusCode, 304)
  for (const [range, status, body, content] of [
    ['bytes=2-4', 206, '234', 'bytes 2-4/10'],
    ['bytes=7-', 206, '789', 'bytes 7-9/10'],
    ['bytes=-2', 206, '89', 'bytes 8-9/10'],
    ['bytes=5-99', 206, '56789', 'bytes 5-9/10'],
    ['bytes=10-', 416, '', 'bytes */10'],
  ] as const) {
    const part = await user.get('file/' + id, { range })
    assert.deepEqual([part.statusCode, part.body, part.headers['content-range']], [status, body, content])
  }
  assert.equal((await user.get('file/' + id, { range: 'bytes=1-2', 'if-range': '"alt"' })).statusCode, 200)
  const page = (await user.write({ name: 'x.html', type: 'write', parent: 'documents' }, bytes)).json().id
  assert.equal((await user.get('file/' + page)).headers['content-type'], 'application/octet-stream')
  // Damaged content must not arrive as if it were complete.
  await writeFile(root + '/data/blobs/' + hash(bytes), '0123456780')
  await assert.rejects(server.db.read(hash(bytes)), /Integrität/)
})
test('Speicherlimit zählt Versionen, Löschen bleibt immer möglich', async () => {
  const user = await guest(),
    bytes = Buffer.alloc(400_000, 1)
  const { id, rev } = (await user.write({ type: 'write', name: 'g.bin', parent: 'documents' }, bytes)).json()
  assert.equal((await user.write({ type: 'write', id, rev }, bytes)).statusCode, 200)
  assert.equal((await user.write({ type: 'write', id, rev: rev + 1 }, bytes)).statusCode, 413)
  // Over the limit, for example because the operator lowered it
  const account = await user.state()
  await server.data.change(account.id, { key: account.id + '.x', expires: Date.now() }, (a) => ({
    account: { ...a, items: a.items.map((i) => (i.id === id ? { ...i, size: 9_000_000 } : i)) },
    result: {},
  }))
  assert.equal((await user.act({ type: 'settings', patch: { left: true } })).statusCode, 200)
  assert.equal((await user.act({ type: 'create', name: 'n', parent: 'home', folder: true })).statusCode, 200)
  for (const op of ['delete', 'purge'])
    assert.equal((await user.act({ type: 'file', op, id })).statusCode, 200)
  assert.equal((await user.act({ type: 'settings', patch: { defaults: huge(501) } })).statusCode, 400)
})
const huge = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => ['.e' + i, 'editor']))
test('Sitzungen verlängern sich bei Nutzung bis zur Obergrenze', async () => {
  const user = await guest(),
    { sessions } = await user.state()
  const id = sessions[0].id,
    hour = 3600000
  const set = (since: number, expires: number) =>
    server.db.change<Session, void>('session', id, (s) => {
      s.since = Date.now() + since * hour
      s.expires = Date.now() + expires * hour
    })
  const left = async () => ((await server.db.get<Session>('session', id))!.expires - Date.now()) / hour
  await set(-60, 10)
  await user.get('state')
  assert.ok(Math.abs((await left()) - 72) < 0.1)
  await set(-160, 1)
  await user.get('state')
  assert.ok(Math.abs((await left()) - 8) < 0.1, 'höchstens sieben Tage ab der Anmeldung')
  await set(-100, -1)
  assert.equal((await user.get('state')).statusCode, 401)
})
test('Abgelaufenes und verlassene Gastkonten werden entfernt', async () => {
  await server.db.expire()
  const gone = await guest(),
    stays = await guest()
  const a = await gone.state(),
    b = await stays.state()
  for (const id of [a.id, b.id]) {
    const [login] = (await server.db.list<{ id: string; login: string }>('login', 'guest:')).filter(
      (u) => u.id === id,
    )
    await server.db.change<{ at: number }, void>('login', login.login, (u) => {
      u.at = 0
    })
  }
  await server.db.change<Session, void>('session', a.sessions[0].id, (s) => {
    s.expires = Date.now() - 1
  })
  await server.db.insert('challenge', 'alt', { expires: Date.now() - 1 })
  await server.db.insert('challenge', 'neu', { expires: Date.now() + 60000 })
  assert.equal(await server.db.expire(), 2)
  assert.equal(await server.accounts.clean(), 1)
  assert.equal(await server.db.get('account', a.id), undefined)
  assert.equal((await stays.get('state')).statusCode, 200)
  assert.ok(await server.db.get('challenge', 'neu'))
})
test('Abmelden und Löschen hinterlassen nichts', async () => {
  const user = await guest(),
    { id } = await user.state()
  await user.act({ type: 'settings', patch: { left: true } })
  assert.equal((await server.db.rows('op', id + '.')).length, 1)
  const r = await server.app.inject({
    method: 'POST',
    url: '/api/v1/delete',
    headers: { cookie: user.cookie, ...posts },
  })
  assert.equal(r.headers['clear-site-data'], '"cache"')
  for (const kind of ['op', 'session']) assert.equal((await server.db.rows(kind, id + '.')).length, 0)
  assert.equal(await server.db.get('account', id), undefined)
  assert.equal((await user.get('state')).statusCode, 401)
})
test('Bereinigung löscht nur alte Objekte ohne Verweis, auch bei gleichzeitigem Schreiben', async () => {
  const user = await guest(),
    text = (s: string) => Buffer.from(s + crypto.randomUUID())
  const used = text('benutzt'),
    history = text('alt'),
    orphan = text('verwaist'),
    young = text('neu'),
    again = text('wieder')
  const { id, rev } = (
    await user.write({ type: 'write', name: 'v.txt', parent: 'documents' }, history)
  ).json()
  await user.write({ type: 'write', id, rev }, used)
  for (const bytes of [orphan, young, again]) await server.db.put(bytes)
  const old = new Date(Date.now() - 2 * 86400000)
  for (const name of await readdir(root + '/data/blobs'))
    if (name !== hash(young)) await utimes(root + '/data/blobs/' + name, old, old)
  const [removed] = await Promise.all([server.db.collect(), server.db.put(again)])
  const left = await readdir(root + '/data/blobs')
  assert.ok(removed >= 1)
  assert.deepEqual(
    [used, history, orphan, young, again].map((b) => left.includes(hash(b))),
    [true, true, false, true, true],
  )
  const release = (await server.packages.catalog())[0]
  assert.ok((await server.db.read(release.hash)).length, 'Pakete bleiben')
  const page = await server.packages.server.inject('/' + release.hash + '/index.html')
  assert.equal(page.statusCode, 200)
})
test(
  'Objektspeicher über S3: Bereiche, Prüfsumme und Bereinigung',
  { skip: !process.env.TEST_S3_ENDPOINT },
  async () => {
    const db = await connect({
      DATA_DIR: root + '/s3',
      S3_BUCKET: 'test-' + crypto.randomUUID(),
      S3_ENDPOINT: process.env.TEST_S3_ENDPOINT,
      CREATE_BUCKET: 'true',
    })
    const used = Buffer.from('0123456789'),
      orphan = Buffer.from('verwaist')
    await db.insert('item', 'u.f', { hash: await db.put(used), history: [] })
    await db.put(orphan)
    await db.ready()
    assert.deepEqual(await db.read(hash(used)), used)
    const parts: Buffer[] = []
    for await (const part of await db.open(hash(used), { start: 2, end: 4 })) parts.push(part)
    assert.equal(Buffer.concat(parts).toString(), '234')
    assert.equal(await db.collect(), 0, 'Neues bleibt')
    assert.equal(await db.collect(-60000), 1)
    assert.deepEqual(await db.read(hash(used)), used)
    await assert.rejects(db.read(hash(orphan)), /Objekt fehlt/)
    await db.close()
  },
)
test('Pakete, die sich beim Entpacken aufblähen, werden abgelehnt', async () => {
  const files = unzipSync(await readFile('dist/notes.bosapp'))
  const zeros = new Uint8Array(13 * 1024 * 1024)
  const bomb = Buffer.from(zipSync({ ...files, 'data.json': zeros }, { level: 9 }))
  assert.ok(bomb.length < 100_000)
  await assert.rejects(inspect(bomb), /Paket zu groß/)
  // The directory of the archive claims a smaller size than the data has.
  const size = Buffer.alloc(4)
  size.writeUInt32LE(zeros.length)
  const small = Buffer.alloc(4)
  small.writeUInt32LE(1000)
  for (let i; (i = bomb.indexOf(size)) >= 0;) small.copy(bomb, i)
  await assert.rejects(inspect(bomb))
  const many = Object.fromEntries(
    Array.from({ length: 300 }, (_, i) => ['f' + i + '.json', new Uint8Array(1)]),
  )
  await assert.rejects(inspect(Buffer.from(zipSync({ ...files, ...many }))), /Zu viele Einträge/)
})
test('Präfixe sind keine Suchmuster', async () => {
  for (const key of ['a_c.1', 'abc.1', 'A_c.1', 'a_c.2', 'a%']) await server.db.insert('probe', key, key)
  assert.deepEqual(await server.db.list('probe', 'a_c.'), ['a_c.1', 'a_c.2'])
  assert.deepEqual(await server.db.list('probe', '%'), [])
})
test('App-Pakete: dauerhaft im Cache, gesperrt sofort weg', async () => {
  const [release] = await server.packages.catalog()
  const get = (path: string, headers = {}) =>
    server.packages.server.inject({ url: '/' + release.hash + path, headers })
  const script = await get('/main.js', { 'accept-encoding': 'br' })
  assert.equal(script.headers['cache-control'], 'public, max-age=31536000, immutable')
  assert.equal(script.headers['content-encoding'], 'br')
  assert.match(String((await get('/index.html')).headers['cache-control']), /max-age=3600/)
  const etag = script.headers.etag
  assert.equal((await get('/main.js', { 'if-none-match': etag })).statusCode, 304)
  assert.equal((await get('/fehlt.js')).statusCode, 404)
})
test('Anfragen ohne Anmeldung halten keinen Speicher, Limits gelten je Netz und Konto', async () => {
  const large = await server.app.inject({
    method: 'POST',
    url: '/api/v1/action',
    headers: { ...posts, 'content-type': 'application/octet-stream' },
    payload: Buffer.alloc(1000),
  })
  assert.equal(large.statusCode, 401)
  const json = await server.app.inject({
    method: 'POST',
    url: '/api/v1/session',
    headers: { ...posts, 'content-type': 'application/json', 'x-forwarded-for': '10.1.0.1' },
    payload: '"' + 'x'.repeat(2_000_000) + '"',
  })
  assert.equal(json.statusCode, 413)
  const from = (ip: string, url: string) =>
    server.app.inject({ url, headers: { 'x-forwarded-for': ip } }).then((r) => r.statusCode)
  for (let i = 0; i < 1200; i++) await from('2001:db8:1:2::' + i.toString(16), '/api/v1/config')
  assert.equal(await from('2001:db8:1:2:ffff::1', '/api/v1/config'), 429)
  assert.equal(await from('2001:db8:1:3::1', '/api/v1/config'), 200)
  assert.equal(await from('2001:db8:1:2::1', '/health'), 200)
  const user = await guest(),
    other = await guest()
  for (let i = 0; i < 600; i++) await user.get('state', { 'x-forwarded-for': '10.2.' + (i % 9) + '.1' })
  assert.equal((await user.get('state')).statusCode, 429)
  assert.equal((await other.get('state')).statusCode, 200)
})
test('Bereitschaft unterscheidet sich vom Lebenszeichen', async () => {
  assert.equal((await server.app.inject('/health/ready')).statusCode, 200)
})
test('Plätze werden der Reihe nach vergeben und bei Abbruch frei', async () => {
  const take = budget(10, 2),
    first = await take(8),
    gone = new AbortController()
  const order: string[] = []
  const large = take(9, gone.signal).then(
      () => order.push('groß'),
      () => order.push('abgebrochen'),
    ),
    small = take(2).then(() => order.push('klein'))
  await assert.rejects(take(1), /ausgelastet/)
  gone.abort()
  await Promise.all([large, small])
  assert.deepEqual(order, ['abgebrochen', 'klein'])
  first()
  first()
  await take(8)
})
test('Datenbank der Vorversion wird übernommen', async () => {
  const table =
    'CREATE TABLE records (kind TEXT NOT NULL,k TEXT NOT NULL,data TEXT NOT NULL,etag TEXT NOT NULL,PRIMARY KEY(kind,k))'
  const data = JSON.stringify({ expires: 5 }),
    values = `INSERT INTO records VALUES('session','u.1','${data}','${hash(data)}'),('account','u','{}','${hash('{}')}')`
  const DATA_DIR = root + '/alt'
  await mkdir(DATA_DIR)
  const DATABASE_URL = await schema(table + ';' + values)
  if (!DATABASE_URL) {
    const old = new DatabaseSync(DATA_DIR + '/os.sqlite')
    old.exec(table + ';' + values)
    old.close()
  }
  for (let start = 0; start < 2; start++) {
    const db = await connect({ DATA_DIR, DATABASE_URL })
    assert.equal(await db.expire(), start ? 0 : 1)
    assert.deepEqual(await db.list('account', 'u'), [{}])
    await db.close()
  }
})
