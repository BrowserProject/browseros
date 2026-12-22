import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, request, type Server } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import { build } from '../apps/api/server.ts'
import { readState, change, subscribe, type Status } from '../packages/sync/index.ts'
import type { State } from '../packages/contracts/index.ts'
const origin = 'http://localhost:5173',
  account = 'live' + crypto.randomUUID().slice(0, 8)
const until = async (ok: () => unknown, what: string, ms = 15000) => {
  for (const end = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 10)))
    if (Date.now() > end) assert.fail('Zeitüberschreitung: ' + what)
}
/** A proxy that passes responses on only when they are complete, like a Cloudflare quick tunnel. */
function proxy(port: () => number, mode: { buffer: boolean; down: boolean; paths: string[] }) {
  return createServer((req, res) => {
    mode.paths.push(req.url!)
    if (mode.down) return void req.socket.destroy()
    const inner = request(
      { port: port(), host: '127.0.0.1', path: req.url, method: req.method, headers: req.headers },
      async (answer) => {
        if (!mode.buffer) {
          res.writeHead(answer.statusCode!, answer.headers)
          return void answer.on('error', () => res.destroy()).pipe(res)
        }
        const parts: Buffer[] = []
        try {
          for await (const part of answer) parts.push(part)
          res.writeHead(answer.statusCode!, answer.headers).end(Buffer.concat(parts))
        } catch {
          res.destroy()
        }
      },
    )
    inner.on('error', () => res.destroy())
    res.on('close', () => inner.destroy())
    req.pipe(inner)
  })
}
test('Änderungen kommen über Ereignisse, durch puffernde Proxys und nach einem Abbruch an', async (t) => {
  const dir = await mkdtemp(tmpdir() + '/bos-live-')
  const server = await build({ DATA_DIR: dir, ENGINE: 'off', DATABASE_URL: process.env.TEST_DATABASE_URL })
  const mode = { buffer: false, down: false, paths: [] as string[] }
  const front: Server = proxy(() => (server.app.server.address() as AddressInfo).port, mode)
  await server.app.listen({ host: '127.0.0.1', port: 0 })
  front.listen(0, '127.0.0.1')
  await once(front, 'listening')
  const base = 'http://127.0.0.1:' + (front.address() as AddressInfo).port
  let cookie = ''
  const native = globalThis.fetch
  globalThis.fetch = (path, options) =>
    native(base + path, { ...options, headers: { ...options?.headers, cookie, origin } })
  class Events {
    onmessage?: (e: { data: string }) => void
    onerror?: () => void
    #abort = new AbortController()
    constructor(path: string) {
      void (async () => {
        const response = await fetch(path, { signal: this.#abort.signal })
        assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8')
        let text = ''
        for await (const part of response.body!.pipeThrough(new TextDecoderStream())) {
          text += part
          for (let end; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2)) {
            const data = /^data: (.*)$/m.exec(text.slice(0, end))?.[1]
            if (data !== undefined) this.onmessage?.({ data })
          }
        }
        throw Error('Ende')
      })().catch(() => this.#abort.signal.aborted || this.onerror?.())
    }
    close() {
      this.#abort.abort()
    }
  }
  const globals = {
    EventSource: Events,
    document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
    window: new EventTarget(),
  }
  Object.assign(globalThis, globals)
  const stops: (() => void)[] = []
  t.after(async () => {
    stops.forEach((stop) => stop())
    globalThis.fetch = native
    for (const name of Object.keys(globals)) Reflect.deleteProperty(globalThis, name)
    front.closeAllConnections()
    front.close()
    await server.close()
    await rm(dir, { recursive: true, force: true })
  })
  const signIn = async (type: string) => {
    const r = await fetch('/api/v1/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-browseros': '1' },
      body: JSON.stringify({ type, name: account, password: 'langes-passwort' }),
    })
    assert.equal(r.status, 200, await r.clone().text())
    return r.headers.getSetCookie()[0].split(';')[0]
  }
  const other = await signIn('register')
  cookie = await signIn('login')
  /** The other device; bypasses the proxy and the client under test. */
  const remote = async (accent: string) => {
    const r = await server.app.inject({
      method: 'POST',
      url: '/api/v1/action',
      headers: { cookie: other, origin, 'x-browseros': '1', 'x-request-id': crypto.randomUUID() },
      payload: { type: 'settings', patch: { accent } },
    })
    assert.equal(r.statusCode, 200, r.body)
  }
  let state: State = await readState(),
    loads = 0,
    status: Status = { online: false }
  const start = () => {
    const stop = subscribe(
      state.id,
      async () => {
        loads++
        state = await readState()
      },
      (s) => (status = s),
    )
    stops.push(stop)
    return stop
  }
  const stop = start()
  await until(() => status.online, 'verbunden')
  assert.equal(loads, 0, 'gleicher Stand wird nicht noch einmal geladen')

  const items = state.items
  await remote('#111111')
  await until(() => state.settings.accent === '#111111', 'Ereignis')
  assert.equal(state.items, items, 'unveränderte Teile behalten ihre Identität')
  assert.equal(loads, 1)

  mode.paths.length = 0
  await change(state.id, { type: 'settings', patch: { left: true } })
  state = await readState()
  assert.equal(state.settings.left, true)
  await new Promise((r) => setTimeout(r, 300))
  assert.deepEqual(mode.paths, ['/api/v1/action'], 'eigene Änderung braucht nur eine Anfrage')

  mode.down = true
  front.closeAllConnections()
  await until(() => !status.online, 'getrennt')
  await remote('#222222')
  mode.down = false
  await until(() => status.online && state.settings.accent === '#222222', 'wieder verbunden')
  stop()

  mode.buffer = true
  status = { online: false }
  start()
  await until(() => status.online, 'Ersatz für den angehaltenen Strom')
  mode.paths.length = 0
  await new Promise((r) => setTimeout(r, 200))
  const begin = Date.now()
  await remote('#333333')
  await until(() => state.settings.accent === '#333333', 'Antwort auf wartende Anfrage')
  t.diagnostic('Änderung durch puffernden Proxy nach ' + (Date.now() - begin) + ' ms')
  assert.ok(mode.paths.length <= 3, 'wartet, statt ständig zu fragen: ' + mode.paths.length)

  await server.app.inject({
    method: 'POST',
    url: '/api/v1/logout',
    headers: { cookie: other, origin, 'x-browseros': '1' },
  })
  await until(() => state.sessions.length === 1, 'abgemeldetes Gerät verschwindet')
})
test('Offene Ströme halten das Beenden nicht auf und enden mit der Sitzung', async (t) => {
  const dir = await mkdtemp(tmpdir() + '/bos-close-')
  const server = await build({ DATA_DIR: dir, ENGINE: 'off', DATABASE_URL: process.env.TEST_DATABASE_URL })
  t.after(() => rm(dir, { recursive: true, force: true }))
  await server.app.listen({ host: '127.0.0.1', port: 0 })
  const base = 'http://127.0.0.1:' + (server.app.server.address() as AddressInfo).port
  const headers = { origin, 'x-browseros': '1', 'content-type': 'application/json' }
  const guest = async () => {
    const r = await fetch(base + '/api/v1/session', { method: 'POST', headers, body: '{"type":"guest"}' })
    return r.headers.getSetCookie()[0].split(';')[0]
  }
  const cookie = await guest(),
    second = await guest()
  const stream = await fetch(base + '/api/v1/events', { headers: { cookie } })
  const wait = await fetch(base + '/api/v1/state', { headers: { cookie: second } })
  const { revision } = (await wait.json()) as State
  await fetch(base + '/api/v1/logout', { method: 'POST', headers: { ...headers, cookie }, body: '{}' })
  assert.match(await stream.text(), /^retry: \d+\n\ndata: [\w.-]+\n\n$/)
  const poll = fetch(base + '/api/v1/state?wait=25&since=' + revision, { headers: { cookie: second } }),
    open = await fetch(base + '/api/v1/events', { headers: { cookie: second } })
  await until(() => server.updates.count() === 2, 'zwei offene Verbindungen')
  const begin = Date.now()
  await server.close()
  assert.ok(Date.now() - begin < 5000)
  await open.text()
  assert.equal((await poll).status, 200)
})
