import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { sleep, start, posts } from './api-help.ts'
import type { State } from '../packages/contracts/index.ts'
import type { Status } from '../packages/sync/index.ts'
/** The queue in memory instead of IndexedDB. */
const data = new Map<string, unknown>()
Object.assign(globalThis, { testQueue: data })
const store = `const m = globalThis.testQueue
export const keys = async () => [...m.keys()]
export const get = async (k) => (globalThis.testReads?.push(k), m.get(k))
export const getMany = async (ks) => ks.map((k) => m.get(k))
export const setMany = async (all) => all.forEach(([k, v]) => m.set(k, v))
export const delMany = async (ks) => ks.forEach((k) => m.delete(k))
export const update = async (k, f) => void m.set(k, f(m.get(k)))`
registerHooks({
  resolve: (id, context, next) =>
    id === 'idb-keyval'
      ? { url: 'data:text/javascript,' + encodeURIComponent(store), shortCircuit: true }
      : next(id, context),
})
type Fail = (path: string, headers: Record<string, string>) => Response | Error | undefined
/** The part of a browser that packages/sync uses. A stream tells the revision like the server does. */
async function client(t: test.TestContext, s: Awaited<ReturnType<typeof start>>, stream = true) {
  const paths: string[] = []
  const own = { fail: undefined as Fail | undefined, paths, cookie: (await s.guest()).cookie }
  const native = globalThis.fetch
  globalThis.fetch = (async (path: string, o: RequestInit = {}) => {
    paths.push(path)
    const failed = own.fail?.(path, o.headers as Record<string, string>)
    if (failed instanceof Error) throw failed
    if (failed) return failed
    const r = await s.server.app.inject({
      method: (o.method || 'GET') as 'GET',
      url: path,
      headers: { ...posts, cookie: own.cookie, ...(o.headers as Record<string, string>) },
      payload: o.body instanceof Blob ? Buffer.from(await o.body.arrayBuffer()) : (o.body as string),
    })
    return new Response(r.body, { status: r.statusCode, headers: r.headers as Record<string, string> })
  }) as typeof fetch
  class Events {
    onmessage?: (e: { data: string }) => void
    timer = setInterval(async () => {
      if (!stream) return
      const r = await s.server.app
        .inject({ url: '/api/v1/state', headers: { cookie: own.cookie } })
        .catch(() => undefined)
      if (r?.statusCode === 200) this.onmessage?.({ data: r.json().revision })
    }, 100)
    close() {
      clearInterval(this.timer)
    }
  }
  const globals = {
    EventSource: Events,
    document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
    window: new EventTarget(),
  }
  Object.assign(globalThis, globals)
  data.clear()
  const sync = await import('../packages/sync/index.ts')
  let state: State = await sync.readState()
  const refresh = async () => {
    state = await sync.readState()
  }
  const seen: Status[] = []
  const stop = sync.subscribe(state.id, refresh, (status) => seen.push(status))
  t.after(() => {
    stop()
    globalThis.fetch = native
    for (const name of Object.keys(globals)) Reflect.deleteProperty(globalThis, name)
  })
  return { own, sync, seen, refresh, state: () => state }
}
const until = async (ok: () => unknown, what: string, ms = 15000) => {
  for (const end = Date.now() + ms; !(await ok()); await sleep(20))
    if (Date.now() > end) assert.fail('Zeitüberschreitung: ' + what)
}
const write = (name: string, parent = 'documents') => ({ type: 'write', parent, name })
const refuse = (status: number) => new Response('{"error":"Gerade nicht"}', { status })
test('Eine vorgemerkte Datei geht auch ohne Verbindungsabbruch hinaus', async (t) => {
  const s = await start(t),
    c = await client(t, s)
  await until(() => c.seen.at(-1)?.online, 'verbunden')
  for (const [n, answer] of [refuse(503), refuse(429), new TypeError('fetch failed')].entries()) {
    let once = true
    c.own.fail = (path) => {
      if (!path.endsWith('action') || !once) return
      once = false
      return answer
    }
    await assert.rejects(c.sync.change(c.state().id, write(n + '.txt'), new Blob(['Text'])), /vorgemerkt/)
    assert.equal((await c.sync.pending(c.state().id)).length, 1)
    await until(() => !data.size, 'gesendet ' + n)
    await until(() => c.state().items.some((i) => i.name === n + '.txt'), 'sichtbar ' + n)
  }
})
test('Endgültig abgelehnte Dateien lassen sich nennen und verwerfen', async (t) => {
  const s = await start(t),
    c = await client(t, s),
    { id } = c.state()
  await until(() => c.seen.at(-1)?.online, 'verbunden')
  const { id: folder } = await c.sync.change(id, {
    type: 'create',
    name: 'weg',
    parent: 'documents',
    folder: true,
  })
  c.own.fail = (path) => (path.endsWith('action') ? new TypeError('fetch failed') : undefined)
  await assert.rejects(c.sync.change(id, write('a.txt', folder), new Blob(['Inhalt'])))
  await assert.rejects(c.sync.change(id, write('b.txt'), new Blob(['B'])))
  assert.deepEqual(await c.sync.refused(id), [], 'noch nicht entschieden')
  c.own.fail = undefined
  await c.sync.change(id, { type: 'file', op: 'delete', id: folder })
  await until(() => c.seen.some((s) => s.error === 'Ordner fehlt'), 'Meldung')
  const [file, ...rest] = await c.sync.refused(id)
  assert.equal(rest.length, 0)
  const body = await c.sync.waitingBody(id, file.key)
  assert.deepEqual([file.name, file.error, await body!.text()], ['a.txt', 'Ordner fehlt', 'Inhalt'])
  await until(async () => (await c.sync.pending(id)).length === 1, 'b.txt gesendet')
  // Only a reconnect asks again, and says so again.
  const count = c.seen.length
  await sleep(4000)
  assert.equal(c.seen.length, count)
  await c.sync.discard('jemand', file.key)
  assert.equal((await c.sync.pending(id)).length, 1, 'nur eigene')
  await c.sync.discard(id, file.key)
  assert.deepEqual(await c.sync.pending(id), [])
  assert.equal(data.size, 0)
})
for (const stream of [true, false])
  test(
    'Offene Fenster übernehmen eine zurückgespielte Sicherung, ' + (stream ? 'Strom' : 'Abfrage'),
    async (t) => {
      const s = await start(t),
        c = await client(t, s, stream),
        { id } = c.state()
      await until(() => c.seen.at(-1)?.online, 'verbunden')
      const backup = await s.server.db.query('SELECT * FROM records')
      const fresh = (name: string) =>
        c.sync.change(id, { type: 'create', name, parent: 'documents', folder: true })
      for (const name of ['a', 'b', 'c']) await fresh(name)
      await c.refresh()
      await until(() => c.state().items.length === 9, 'Ordner sichtbar')
      c.own.fail = () => new TypeError('fetch failed')
      await s.again(async (db) => {
        await db.query('DELETE FROM records')
        for (const row of backup as unknown as Record<string, string>[])
          await db.query('INSERT INTO records(kind,k,data,etag,expires) VALUES(?,?,?,?,?)', [
            row.kind,
            row.k,
            row.data,
            row.etag,
            row.expires,
          ])
      })
      c.own.paths.length = 0
      c.own.fail = undefined
      await until(() => c.state().items.length === 6, 'Stand der Sicherung', 40000)
      await sleep(1500)
      assert.ok(c.own.paths.length < 12, 'ständige Anfragen: ' + c.own.paths.length)
      await fresh('danach')
      await c.refresh()
      await until(() => c.state().items.at(-1)!.name === 'danach', 'neue Änderung')
    },
  )
test('Eine lange Anfrage, die sofort und leer zurückkommt, wird nicht zur Schleife', async (t) => {
  const s = await start(t),
    c = await client(t, s, false)
  await until(() => c.seen.at(-1)?.online, 'verbunden')
  c.own.fail = (path) =>
    path.includes('wait=')
      ? new Response(JSON.stringify({ rev: 1, revision: c.state().revision }), { status: 200 })
      : undefined
  await s.guest()
  await c.sync.change(c.state().id, { type: 'settings', patch: { left: true } })
  c.own.paths.length = 0
  await sleep(3500)
  assert.ok(c.own.paths.length <= 5, 'Anfragen: ' + c.own.paths.length)
})
test('Zwei Fassungen aus zwei Tabs kommen beide an, nur die eigene ältere wird ersetzt', async (t) => {
  const s = await start(t),
    c = await client(t, s),
    { id } = c.state()
  await until(() => c.seen.at(-1)?.online, 'verbunden')
  const file = await c.sync.change(id, write('Plan.txt'), new Blob(['Anfang']))
  const save = (text: string, options = {}) =>
    c.sync
      .change(id, { type: 'write', id: file.id, rev: file.rev, name: 'Plan.txt' }, new Blob([text]), options)
      .then(
        () => assert.fail('gesendet'),
        (e: { key: string; message: string }) => {
          assert.match(e.message, /^Lokal vorgemerkt/)
          return e.key
        },
      )
  c.own.fail = (path) => (path.endsWith('action') ? new TypeError('fetch failed') : undefined)
  const older = await save('Tab 1, erste Fassung')
  await save('Tab 2')
  await save('Tab 1, zweite Fassung', { replaces: older })
  assert.equal((await c.sync.pending(id)).length, 2)
  c.own.fail = undefined
  await until(async () => !(await c.sync.pending(id)).length, 'gesendet')
  await until(() => c.seen.some((s) => s.conflicts === 1), 'Meldung')
  await c.refresh()
  const files = c.state().items.filter((i) => !i.folder)
  const text = async (id: string) => (await c.sync.readFile(id)).text()
  assert.deepEqual((await Promise.all(files.map(async (i) => i.name + ': ' + (await text(i.id))))).sort(), [
    'Plan (Konfliktkopie).txt: Tab 1, zweite Fassung',
    'Plan.txt: Tab 2',
  ])
  assert.equal(data.size, 0)
})
test('Die Warteschlange lädt Inhalte einzeln, eine der Vorversion wird übernommen', async (t) => {
  const s = await start(t),
    c = await client(t, s),
    { id } = c.state()
  await until(() => c.seen.at(-1)?.online, 'verbunden')
  c.own.fail = (path) => (path.endsWith('action') ? new TypeError('fetch failed') : undefined)
  for (const name of ['a', 'b']) await c.sync.change(id, write(name), new Blob([name])).catch(() => {})
  const op = crypto.randomUUID(),
    body = new TextEncoder().encode('alt').buffer
  data.set('browseros:' + id + ':' + op, { cmd: write('alt'), op, when: 1, body, error: 'früher' })
  data.set('browseros:fremd:' + op, { cmd: write('fremd'), op, when: 1, body })
  const jobs = await c.sync.pending(id)
  assert.deepEqual(
    jobs.map(([, j]) => [j.cmd.name, j.size, j.error]),
    [
      ['alt', 3, 'früher'],
      ['a', 1, undefined],
      ['b', 1, undefined],
    ],
  )
  const reads: string[] = []
  Object.assign(globalThis, { testReads: reads })
  t.after(() => Reflect.deleteProperty(globalThis, 'testReads'))
  await c.sync.pending(id)
  assert.deepEqual(reads, [], 'kein Inhalt für die Liste')
  assert.equal(await (await c.sync.waitingBody(id, 'browseros:' + id + ':' + op))!.text(), 'alt')
  c.own.fail = undefined
  for (const type of ['offline', 'online']) window.dispatchEvent(new Event(type))
  await until(async () => !(await c.sync.pending(id)).length, 'gesendet')
  assert.deepEqual([...data.keys()], ['browseros:fremd:' + op])
})
test('Am Limit wird gewartet, solange der Server es sagt', async (t) => {
  const s = await start(t),
    c = await client(t, s),
    { id } = c.state()
  await until(() => c.seen.at(-1)?.online, 'verbunden')
  const times: number[] = []
  c.own.fail = (path) => {
    if (!path.endsWith('action')) return
    times.push(Date.now())
    if (times.length < 3)
      return new Response('{"error":"Zu viele"}', { status: 429, headers: { 'Retry-After': '4' } })
  }
  // Whoever repeats it anyway gets the time and nothing is queued.
  await assert.rejects(
    c.sync.change(id, write('a'), new Blob(['a']), { wait: true }),
    (e: { status: number; wait: number }) => e.status === 429 && e.wait === 4,
  )
  assert.equal(data.size, 0)
  await assert.rejects(c.sync.change(id, write('a'), new Blob(['a'])), /vorgemerkt/)
  await until(async () => !(await c.sync.pending(id)).length, 'gesendet')
  assert.equal(times.length, 3)
  assert.ok(times[2] - times[1] >= 4000, String(times[2] - times[1]))
  // The state itself: not offline, only later
  c.seen.length = 0
  let limited = 0
  c.own.fail = (path) =>
    path.includes('state') && !limited++
      ? new Response('{"error":"Zu viele"}', { status: 429, headers: { 'Retry-After': '1' } })
      : undefined
  await s.server.app.inject({
    method: 'POST',
    url: '/api/v1/action',
    headers: { ...posts, cookie: c.own.cookie, 'x-request-id': crypto.randomUUID() },
    payload: { type: 'settings', patch: { left: true } },
  })
  await until(() => c.state().settings.left, 'geladen')
  assert.ok(limited > 1)
  assert.deepEqual(c.seen, [])
})
test('Eine Datei, die immer wieder scheitert, hält die anderen nicht auf', async (t) => {
  const s = await start(t),
    c = await client(t, s),
    { id } = c.state()
  await until(() => c.seen.at(-1)?.online, 'verbunden')
  for (const answer of [refuse(408), new TypeError('fetch failed')]) {
    c.own.fail = (path) => (path.endsWith('action') ? new TypeError('fetch failed') : undefined)
    for (const name of ['groß', 'a', 'b'])
      await c.sync.change(id, write(name), new Blob([name])).catch(() => {})
    c.own.fail = (_path, headers) =>
      decodeURIComponent(headers?.['X-Command'] || '').includes('groß') ? answer : undefined
    await until(async () => (await c.sync.pending(id)).length === 1, 'die anderen gesendet')
    const [[key, job]] = await c.sync.pending(id)
    assert.deepEqual([job.cmd.name, job.error], ['groß', undefined])
    await c.sync.discard(id, key)
    for (const type of ['offline', 'online']) window.dispatchEvent(new Event(type))
    await until(() => c.seen.at(-1)?.online, 'wieder verbunden')
  }
})
test('Eine späte Antwort bringt das vorige Konto nicht zurück', async (t) => {
  const s = await start(t),
    c = await client(t, s),
    { id } = c.state()
  await until(() => c.seen.at(-1)?.online, 'verbunden')
  const native = globalThis.fetch
  let hold = () => {}
  const held = new Promise<void>((done) => (hold = done))
  globalThis.fetch = async (path, o) => {
    const answer = await native(path, o)
    if (String(path).endsWith('action')) await held
    return answer
  }
  t.after(() => (globalThis.fetch = native))
  const late = c.sync.change(id, write('foto'), new Blob(['x']))
  await sleep(300)
  c.own.cookie = (await s.guest({ cookie: c.own.cookie })).cookie
  await until(() => c.state().id !== id, 'neues Konto')
  const { id: next } = c.state()
  hold()
  await late
  assert.equal((await c.sync.readState()).id, next)
})
test('Eine Anfrage für das vorige Konto wird abgelehnt und zeigt das neue', async (t) => {
  const s = await start(t),
    // Without a stream only the refusal can tell.
    c = await client(t, s, false),
    { id } = c.state()
  const before = c.own.cookie
  c.own.cookie = (await s.guest()).cookie
  await assert.rejects(c.sync.api('delete', {}), { status: 409, message: 'Konto gewechselt' })
  await until(() => c.state().id !== id, 'neues Konto', 3000)
  // A file of the previous one waits for its owner instead of being refused for good.
  await assert.rejects(c.sync.change(id, write('von A'), new Blob(['A'])), /vorgemerkt/)
  assert.deepEqual(
    (await c.sync.pending(id)).map(([, j]) => j.error),
    [undefined],
  )
  c.own.cookie = before
  assert.equal((await c.sync.retry(id)).sent, 1)
})
test('Ein verdeckter Tab lädt erst, wenn man ihn ansieht', async (t) => {
  const s = await start(t),
    c = await client(t, s),
    { id } = c.state(),
    page = document as unknown as { visibilityState: string }
  await until(() => c.seen.at(-1)?.online, 'verbunden')
  const show = (state: string) => {
    page.visibilityState = state
    document.dispatchEvent(new Event('visibilitychange'))
  }
  show('hidden')
  c.own.paths.length = 0
  for (const volume of [1, 2, 3]) {
    await s.server.app.inject({
      method: 'POST',
      url: '/api/v1/action',
      headers: { ...posts, cookie: c.own.cookie, 'x-request-id': crypto.randomUUID() },
      payload: { type: 'settings', patch: { volume } },
    })
    await sleep(300)
  }
  assert.deepEqual(c.own.paths, [])
  show('visible')
  await until(() => c.state().settings.volume === 3, 'geladen', 2000)
  assert.equal(c.own.paths.length, 1)
  // A restart of the server and another account count at once.
  show('hidden')
  const { epoch } = c.state()
  await s.again()
  await until(() => c.state().epoch !== epoch, 'neu gestarteter Server', 5000)
  c.own.cookie = (await s.guest()).cookie
  await assert.rejects(c.sync.api('logout', {}))
  await until(() => c.state().id !== id, 'neues Konto', 2000)
})
test('Nach einer beendeten Sitzung geht der Abgleich mit der neuen weiter', async (t) => {
  const s = await start(t),
    c = await client(t, s, false)
  await until(() => c.seen.at(-1)?.online, 'verbunden')
  await until(() => c.own.paths.some((p) => p.includes('wait=25')), 'lange Anfrage')
  // The request is refused, and loading the state fails for lack of a connection.
  let n = 0
  c.own.fail = (path) => {
    if (!path.includes('state')) return
    n++
    return n === 1 ? refuse(401) : n < 4 ? new TypeError('fetch failed') : undefined
  }
  const act = (volume: number) =>
    s.server.app.inject({
      method: 'POST',
      url: '/api/v1/action',
      headers: { ...posts, cookie: c.own.cookie, 'x-request-id': crypto.randomUUID() },
      payload: { type: 'settings', patch: { volume } },
    })
  await act(11)
  await until(() => c.state().settings.volume === 11, 'erste Änderung')
  await until(() => n >= 4, 'lange Anfrage abgelehnt')
  await act(12)
  await until(() => c.state().settings.volume === 12, 'zweite Änderung')
})
test('Eine Übertragung ohne Antwort hält nach einem Netzwechsel nichts auf', async (t) => {
  const s = await start(t),
    c = await client(t, s),
    { id } = c.state()
  await until(() => c.seen.at(-1)?.online, 'verbunden')
  c.own.fail = (path) => (path.endsWith('action') ? new TypeError('fetch failed') : undefined)
  await c.sync.change(id, write('a'), new Blob(['a'])).catch(() => {})
  c.own.fail = undefined
  const native = globalThis.fetch
  t.after(() => (globalThis.fetch = native))
  let hanging = 0
  globalThis.fetch = (path, o) =>
    !String(path).endsWith('action') || hanging++
      ? native(path, o)
      : new Promise((_, reject) => o?.signal?.addEventListener('abort', () => reject(o.signal!.reason)))
  await until(() => hanging, 'erster Versuch')
  // The status was never lost, only the network is another one.
  window.dispatchEvent(new Event('online'))
  await until(async () => !(await c.sync.pending(id)).length, 'gesendet', 1500)
})
