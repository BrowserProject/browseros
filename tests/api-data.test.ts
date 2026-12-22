import test from 'node:test'
import assert from 'node:assert/strict'
import { posts, sleep, start } from './api-help.ts'
import { tmpdir } from 'node:os'
import { apply } from '../apps/api/actions.ts'
import { build } from '../apps/api/server.ts'
import { number, SetupError } from '../apps/api/env.ts'
import { bodies } from '../apps/api/limit.ts'
import { defaults, maxDepth, type Account, type Action, type Item } from '../packages/contracts/index.ts'
import { createItem, initialFiles, lineage } from '../packages/files/index.ts'
type Server = Awaited<ReturnType<typeof start>>
const sign = (s: Server, type: string, name: string, cookie?: string) =>
  s.server.app.inject({
    method: 'POST',
    url: '/api/v1/session',
    headers: { ...posts, ...(cookie && { cookie }) },
    payload: { type, name, password: 'langes-passwort' },
  })
const jar = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie']).split(';')[0]
const owner = (cookie: string) => cookie.split('=')[1].split('.')[0]
test('Ein Tab mit dem alten Konto handelt nicht für das neue', async (t) => {
  const s = await start(t),
    anna = jar(await sign(s, 'register', 'anna')),
    get = (path: string, cookie: string) =>
      s.server.app.inject({ url: '/api/v1/' + path, headers: { cookie } })
  const { revision } = (await get('state', anna)).json(),
    open = get('events', anna),
    poll = get('state?wait=20&since=' + revision, anna)
  await sleep(100)
  assert.equal(s.server.updates.count(), 2)
  const bert = jar(await sign(s, 'register', 'bert', anna))
  const limit = sleep(3000).then(() => 'offen')
  assert.notEqual(await Promise.race([open, limit]), 'offen', 'Ereignisstrom endet')
  assert.equal(((await Promise.race([poll, limit])) as Awaited<typeof poll>).statusCode, 401)
  const post = (path: string, payload = {}, as = owner(anna)) =>
    s.server.app.inject({
      method: 'POST',
      url: '/api/v1/' + path,
      headers: {
        ...posts,
        cookie: bert,
        'x-account-id': as,
        'x-request-id': crypto.randomUUID(),
        'content-type': 'application/json',
      },
      payload: JSON.stringify(payload),
    })
  const { sessions } = (await get('state', bert)).json()
  for (const [path, payload] of Object.entries({
    delete: {},
    logout: {},
    revoke: { id: sessions[0].id },
    submit: {},
    review: { hash: 'a'.repeat(64), status: 'report', reason: 'falsch' },
    ticket: { pid: crypto.randomUUID() },
    action: { type: 'settings', patch: { left: true } },
  })) {
    const r = await post(path, payload)
    assert.deepEqual([path, r.statusCode, r.json().error], [path, 409, 'Konto gewechselt'])
  }
  assert.equal((await get('state', bert)).json().name, 'bert')
  for (const name of ['anna', 'bert']) assert.equal((await sign(s, 'login', name)).statusCode, 200, name)
  assert.equal((await post('delete', {}, owner(bert))).statusCode, 200)
  assert.equal((await sign(s, 'login', 'bert')).statusCode, 401)
})
/** An account with one chain of folders. */
function chain(depth: number): Account & { ids: string[] } {
  const items = initialFiles(),
    ids: string[] = []
  for (let n = 0; n < depth; n++) {
    const i = createItem(ids.at(-1) || 'documents', 'a', true)
    items.push(i)
    ids.push(i.id)
  }
  const rest = { settings: defaults, installed: {}, storage: {} }
  return { id: 'u', name: 'Test', guest: false, rev: 1, items, ...rest, ids }
}
const run = (a: Account, cmd: Action, blob?: { hash: string; size: number }) => apply(a, cmd, 1e9, [], blob)
const deep = /höchstens 100 Ebenen/
test('Ordner lassen sich nicht beliebig tief verschachteln', () => {
  const a = chain(maxDepth - 2),
    end = a.ids.at(-1)!
  const { account: full, result } = run(a, { type: 'create', name: 'b', parent: end, folder: true })
  assert.equal(lineage(full.items, result.id!).length, maxDepth)
  const create = { type: 'create', name: 'b', parent: result.id! }
  assert.throws(() => run(full, { ...create, folder: true }), deep)
  run(full, { ...create, folder: false })
  run(full, { type: 'write', name: 'b', parent: result.id! }, { hash: 'x', size: 1 })
  const { account: two, result: other } = run(a, { type: 'create', name: 'c', parent: 'music', folder: true })
  const { account: three } = run(two, { type: 'create', name: 'd', parent: other.id!, folder: true })
  for (const op of ['move', 'copy'])
    assert.throws(() => run(three, { type: 'file', op, id: other.id, parent: end }), deep, op)
  run(two, { type: 'file', op: 'move', id: other.id, parent: end })
})
test('Tiefere Ordner von früher bleiben benutzbar und kosten nur ihre Anzahl', () => {
  const a = chain(4900),
    end = a.ids.at(-1)!
  // Steps from a folder to the one above it, which do not depend on how fast this machine is
  let steps = 0
  const count = (items: Item[]) => {
    for (const i of items) {
      const { parent } = i
      Object.defineProperty(i, 'parent', { enumerable: true, get: () => (steps++, parent) })
    }
    return items
  }
  const few = (cmd: Action) => {
    count((a.items = a.items.map((i) => ({ ...i }))))
    steps = 0
    try {
      return run(a, cmd).account
    } finally {
      assert.ok(steps < 8 * a.items.length, cmd.op + ' ' + steps)
    }
  }
  const ids = a.ids.slice(-500).toSorted()
  const gone = few({ type: 'file', op: 'delete', ids })
  a.items = gone.items
  const back = few({ type: 'file', op: 'restore', ids })
  assert.equal(lineage(back.items, end).length, 4901)
  a.items = back.items
  assert.throws(() => few({ type: 'create', name: 'b', parent: end, folder: true }), deep)
  few({ type: 'create', name: 'b', parent: end, folder: false })
  few({ type: 'file', op: 'rename', id: end, name: 'c' })
  // Up is always possible, down is not, and a copy may be as deep as the original.
  assert.equal(
    lineage(few({ type: 'file', op: 'move', id: a.ids[4000], parent: 'music' }).items, end).length,
    901,
  )
  few({ type: 'file', op: 'copy', id: a.ids[4850], parent: a.ids[4849] })
  assert.throws(
    () => few({ type: 'file', op: 'copy', id: a.ids[4850], parent: a.ids[4851] }),
    /Ziel ungültig/,
  )
  assert.throws(() => few({ type: 'file', op: 'copy', ids, parent: 'music' }), /Speicherlimit/)
})
test('Wer das Limit erreicht, erfährt, wann es weitergeht', async (t) => {
  const s = await start(t, { RATE_ACCOUNT: '3', RATE_ADDRESS: '50' }),
    user = await s.guest()
  for (let i = 0; i < 3; i++) await user.get('state')
  const { statusCode, headers } = await user.get('state'),
    wait = Number(headers['retry-after'])
  assert.equal(statusCode, 429)
  assert.ok(wait > 0 && wait <= 60, String(wait))
  const from = { 'x-forwarded-for': '10.7.7.7' }
  let last
  for (let i = 0; i < 51; i++) last = await user.get('config', from)
  assert.equal(last!.statusCode, 429)
  assert.ok(Number(last!.headers['retry-after']) > 0)
})
test('Eine Änderung während einer Störung der Datenbank erreicht die anderen Geräte danach', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const s = await start(t),
    user = await s.guest(),
    { db, updates } = s.server
  const { revision } = await user.state(),
    waiting = user.get('state?wait=20&since=' + revision)
  await sleep(50)
  const { query } = db
  let broken = 0
  db.query = async (sql, params) => {
    if (sql.includes("kind='session' THEN data")) {
      broken++
      throw Object.assign(Error('weg'), { statusCode: 503 })
    }
    return query(sql, params)
  }
  await user.act({ type: 'settings', patch: { left: true } })
  await sleep(50)
  assert.equal(broken, 1)
  t.mock.timers.tick(15000)
  await sleep(50)
  assert.equal(broken, 2, 'fragt erneut')
  db.query = query
  t.mock.timers.tick(15000)
  const answer = await Promise.race([waiting, sleep(2000).then(() => undefined)])
  assert.equal(answer?.json().settings.left, true)
  assert.equal(updates.count(), 0)
})
test('Beim Löschen eines Kontos bleibt nichts von gleichzeitigen Änderungen zurück', async (t) => {
  const s = await start(t),
    user = await s.guest(),
    other = await s.guest(),
    { id } = await user.state(),
    { db } = s.server
  const left = async (id: string) =>
    (await db.query('SELECT k,kind FROM records WHERE k>=? AND k<?', [id, id + '/'])).length
  let removing: Promise<unknown> | undefined
  // What a change adds becomes visible only after the statement of the deletion has started.
  await db.exclusive('account/' + id, async () => {
    const login = (await db.query("SELECT k,data FROM records WHERE kind='login'")).find(
      (r) => JSON.parse(r.data).id === id,
    )!.k
    removing = db.removeUser(login, id)
    await sleep(50)
    await db.insert('item', id + '.spät', { name: 'geheim', history: [] })
  })
  await removing
  assert.equal(await left(id), 0)
  await db.insert('item', id + '.früher', { name: 'geheim', history: [] })
  await db.insert('op', id + '.früher', {})
  const { id: kept } = await other.state(),
    before = await left(kept)
  assert.equal(await db.orphans(), 2)
  assert.equal(await left(id), 0)
  assert.equal(await left(kept), before)
})
test('Je länger andere warten, desto schneller muss ein Upload sein', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1e12 })
  const memory = bodies(65536, 10000),
    size = 16 * 1048576
  t.after(() => memory.stop())
  const send = (user: string, speed: number) => {
    const listeners: (() => void)[] = [],
      socket = {
        bytesRead: 0,
        destroy: () => {
          own.ended = true
          for (const f of listeners) f()
        },
      },
      own = { ended: false, started: false, move: () => void (socket.bytesRead += speed) }
    const req = { complete: false, socket },
      res = { destroyed: false, once: (_: string, f: () => void) => listeners.push(f) }
    void memory.reserve(user, size, true, req as never, res as never).then(
      () => (own.started = true),
      () => {},
    )
    return own
  }
  // Two accounts fill the memory just above the lowest speed; one of them is faster.
  const held = [send('a', 70000), send('a', 70000), send('b', 3e5)]
  await sleep(5)
  const next = send('c', 1e6)
  let seconds = 0
  for (; !next.started && seconds < 60; seconds++) {
    for (const h of held) h.move()
    t.mock.timers.tick(1000)
    await sleep(1)
  }
  assert.ok(next.started && seconds <= 15, 'gewartet: ' + seconds)
  assert.equal(held.filter((h) => h.ended).length, 1, 'nur so viele wie nötig')
  assert.equal(held[2].ended, false)
})
test('Falsche Einstellungen werden beim Start genannt', async () => {
  const wrong = (env: Record<string, string>, message: RegExp) =>
    assert.rejects(build({ DATA_DIR: tmpdir() + '/bos-nie', ENGINE: 'off', ...env }), message)
  await wrong({ QUOTA_MB: 'viel' }, /QUOTA_MB: eine Zahl ab 1 erwartet, nicht „viel“/)
  await wrong({ RATE_ACCOUNT: '0' }, /RATE_ACCOUNT/)
  await wrong({ MODE: 'server' }, /MODE: dev, self oder hosted/)
  await wrong({ MODE: 'self' }, /ORIGIN: https/)
  await wrong({ ORIGIN: 'https://x/' }, /ORIGIN: keine Adresse/)
  assert.throws(() => number({ RELAY_MB: ' 4,5' }, 'RELAY_MB', 1), SetupError)
  assert.equal(number({ RELAY_MB: '' }, 'RELAY_MB', 7), 7)
})
