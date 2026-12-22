import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { WebSocket } from 'ws'
import { build } from '../apps/api/server.ts'
import { network } from '../apps/api/network.ts'
import type { Account } from '../packages/contracts/index.ts'
import Fastify from 'fastify'
import tcp from 'node:net'
import dns from 'node:dns/promises'
import { get } from 'node:http'
test(
  'Private Verbindungen binden Sitzung, Konto und Dienst und enden bei Trennung',
  { skip: !existsSync('.vendor/browser/release'), timeout: 15000 },
  async (t) => {
    const dir = await mkdtemp(tmpdir() + '/bos-net-')
    const server = await build({ DATA_DIR: dir, ENGINE: 'off' })
    const gateway = createServer()
    gateway.on('connect', (req, stream) => {
      assert.equal(req.url, 'wiki')
      assert.equal(req.headers.authorization, 'Bearer internal')
      stream.write('HTTP/1.1 200 OK\r\n\r\n')
      stream.pipe(stream)
    })
    gateway.listen(0, '127.0.0.1')
    await once(gateway, 'listening')
    const host = gateway.address()
    if (!host || typeof host === 'string') throw Error()
    const user = { id: crypto.randomUUID(), session: crypto.randomUUID(), login: 'demo' }
    const db = server.db
    await db.insert('session', user.session, { expires: Date.now() + 100000 })
    await db.insert('account', user.id, { installed: { browser: 'system', private: 'system' } })
    const api = Fastify()
    const origin = 'http://localhost:5473',
      privateBrowser = 'http://localhost:5476'
    const net = await network(
      api,
      {
        GATEWAY: 'http://127.0.0.1:' + host.port,
        GATEWAY_SECRET: 'internal',
        SERVICES: JSON.stringify([{ name: 'wiki', users: [user.id], url: 'https://wiki.example.test' }]),
      },
      {
        apps: 'http://localhost:5474',
        browser: 'http://localhost:5475',
        privateBrowser,
        registration: true,
        oidc: false,
        engine: true,
        mode: 'dev',
      },
      origin,
      db,
      async () => user,
    )
    t.after(async () => {
      await net.close()
      gateway.close()
      await api.close()
      await server.close()
      await rm(dir, { recursive: true, force: true })
    })
    await net.listen('127.0.0.1', 5475)
    const pid = crypto.randomUUID()
    const ticket = (service: string) =>
      api.inject({ method: 'POST', url: '/api/v1/ticket', payload: { pid, service } })
    assert.deepEqual(net.names('other'), [])
    assert.equal((await ticket('other')).statusCode, 403)
    await db.change<Account, void>('account', user.id, (a) => {
      delete a.installed.private
    })
    assert.equal((await ticket('wiki')).statusCode, 403)
    await db.change<Account, void>('account', user.id, (a) => {
      a.installed.private = 'system'
    })
    const grant = await ticket('wiki')
    assert.equal(grant.statusCode, 200)
    const ws = new WebSocket('ws://127.0.0.1:5476/private/', ['bos', 'ticket.' + grant.json().token], {
      origin: privateBrowser,
    })
    await once(ws, 'open')
    ws.send('private data')
    assert.equal((await once(ws, 'message'))[0].toString(), 'private data')
    const closed = once(ws, 'close')
    await api.inject({ method: 'POST', url: '/api/v1/disconnect', payload: { pid } })
    await closed
  },
)

const engine = existsSync('.vendor/browser/release')
/** The public browser on its own port, with one signed-in account. */
async function relay(t: import('node:test').TestContext, port: number, env: Record<string, string> = {}) {
  const dir = await mkdtemp(tmpdir() + '/bos-relay-')
  const server = await build({ DATA_DIR: dir, ENGINE: 'off' })
  const user = { id: crypto.randomUUID(), session: crypto.randomUUID(), login: 'demo' }
  await server.db.insert('session', user.session, { expires: Date.now() + 100000 })
  await server.db.insert('account', user.id, { installed: { browser: 'system' } })
  const api = Fastify()
  const browser = 'http://localhost:' + port
  const net = await network(
    api,
    env,
    {
      apps: 'http://localhost:1',
      browser,
      privateBrowser: 'http://localhost:' + (port + 1),
      registration: true,
      oidc: false,
      engine: true,
      mode: 'dev',
    },
    'http://localhost:' + (port - 2),
    server.db,
    async () => user,
  )
  await net.listen('127.0.0.1', port)
  t.after(async () => {
    await net.close()
    await api.close()
    await server.close()
    await rm(dir, { recursive: true, force: true })
  })
  const ticket = async () =>
    (
      await api.inject({ method: 'POST', url: '/api/v1/ticket', payload: { pid: crypto.randomUUID() } })
    ).json()
  async function connect(token?: string, headers: Record<string, string> = {}, origin = browser) {
    token ??= (await ticket()).token as string
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/wisp/`,
      ['wisp', 'bl-token.' + Buffer.from(token).toString('base64url')],
      { origin, headers },
    )
    const event = await new Promise((resolve) =>
      ws
        .on('error', () => resolve('refused'))
        .on('close', resolve)
        .once('message', () => resolve('open')),
    )
    return { ws, event }
  }
  return { ticket, connect, port, db: server.db, user }
}
/** Opens a stream and returns why the relay ended it. */
function target(ws: WebSocket, id: number, host: string, port = 443) {
  const packet = Buffer.alloc(8 + Buffer.byteLength(host))
  packet[0] = 1
  packet.writeUInt32LE(id, 1)
  packet[5] = 1
  packet.writeUInt16LE(port, 6)
  packet.write(host, 8)
  return new Promise<number>((resolve) => {
    const listen = (data: Buffer) => {
      if (data[0] !== 4 || data.readUInt32LE(1) !== id) return
      ws.off('message', listen)
      resolve(data[5])
    }
    ws.on('message', listen)
    ws.send(packet)
  })
}
const blocked = 0x48
test('Das Relay erreicht keine internen Adressen', { skip: !engine, timeout: 20000 }, async (t) => {
  const { connect } = await relay(t, 5485)
  const { ws, event } = await connect()
  assert.equal(event, 'open')
  let id = 1
  for (const host of [
    '127.0.0.1',
    '127.8.8.8',
    '0.0.0.0',
    '10.0.0.5',
    '172.17.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '100.100.100.200',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fe80::1',
    'fd00::1',
    'fd00:ec2::254',
    'fd7a:115c:a1e0::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    '::127.0.0.1',
    '64:ff9b::7f00:1',
    '64:ff9b:1::a00:1',
    '2002:7f00:1::',
    '2001:0:7f00:1::',
    'fec0::1',
    'ff02::1',
    'localhost',
    // Other ways to write 127.0.0.1
    '2130706433',
    '0x7f.1',
    '0177.0.0.1',
    '127.1',
  ])
    assert.equal(await target(ws, id++, host), blocked, host)
  assert.equal(await target(ws, id++, '1.1.1.1', 22), blocked)
  assert.equal(await target(ws, id++, '1.1.1.1', 25), blocked)
  // A name that shows another address the second time
  const lookup = t.mock.method(dns, 'lookup', (async () => {
    const first = lookup.mock.callCount() === 0
    return [{ address: first ? '127.0.0.1' : '93.184.216.34', family: 4 }]
  }) as unknown as typeof dns.lookup)
  assert.equal(await target(ws, id++, 'rebind.example'), blocked)
  assert.equal(lookup.mock.callCount(), 1)
  lookup.mock.mockImplementation((async () => [
    { address: '::ffff:10.0.0.1', family: 6 },
    { address: '169.254.169.254', family: 4 },
  ]) as unknown as typeof dns.lookup)
  assert.equal(await target(ws, id++, 'mehrere.example'), blocked)
  ws.close()
})
test('Tickets, Herkunft und Grenzen des Relays', { skip: !engine, timeout: 40000 }, async (t) => {
  const { connect, ticket, db, user } = await relay(t, 5495)
  const grant = await ticket()
  const first = await connect(grant.token)
  assert.equal(first.event, 'open')
  assert.equal((await connect(grant.token)).event, 4401)
  assert.equal((await connect(undefined, {}, 'https://fremd.example')).event, 'refused')
  assert.equal((await connect(undefined, { host: 'fremd.example' })).event, 'refused')
  const more = []
  for (let i = 1; i < 24; i++) more.push(connect())
  assert.ok((await Promise.all(more)).every((c) => c.event === 'open'))
  assert.equal((await connect()).event, 4401)
  // The end of the session ends its connections, whatever the client does
  await db.remove('session', user.session)
  await once(first.ws, 'close')
})
test('Eine große Übertragung wird gebremst, nicht getrennt', { skip: !engine, timeout: 60000 }, async (t) => {
  // 36 MB an hour are 10 KB/s
  const { connect } = await relay(t, 5515, { RELAY_MB: '36' })
  const chunk = Buffer.alloc(1048576),
    source = tcp.createServer((socket) => {
      const more = () => {
        while (!socket.destroyed && socket.write(chunk));
      }
      socket.on('error', () => {}).on('drain', more)
      more()
    })
  source.listen(0, '127.0.0.1')
  await once(source, 'listening')
  t.after(() => source.close())
  // The relay itself reaches no local address: only this socket goes elsewhere
  const open = tcp.connect
  t.mock.method(tcp, 'connect', ((to: tcp.NetConnectOpts) =>
    'host' in to && to.host === '93.184.216.34'
      ? Object.defineProperty(open({ port: (source.address() as tcp.AddressInfo).port }), 'remoteAddress', {
          value: to.host,
        })
      : open(to)) as typeof tcp.connect)
  const { ws } = await connect()
  let got = 0,
    ended = false,
    last = Date.now(),
    silence = 0
  ws.on('message', (data: Buffer) => {
    silence = Math.max(silence, Date.now() - last)
    last = Date.now()
    if (data[0] === 2) got += data.length - 5
  })
  ws.on('close', () => (ended = true))
  void target(ws, 1, '93.184.216.34')
  // At the throttled speed this would take most of an hour
  for (const end = Date.now() + 15000; got < 30 * 1048576 && Date.now() < end;)
    await new Promise((r) => setTimeout(r, 50))
  await new Promise((r) => setTimeout(r, 1000))
  const burst = got
  assert.ok(burst >= 30 * 1048576, 'erst mit voller Geschwindigkeit: ' + burst)
  await new Promise((r) => setTimeout(r, 11000))
  assert.ok(got > burst, 'es geht weiter')
  assert.ok(got - burst < 60 * 1048576, 'gebremst: ' + (got - burst))
  assert.equal(ended, false)
  assert.ok(silence < 8000, 'Stille: ' + silence)
  // A second connection of the same account has no new allowance, but it works
  assert.equal((await connect()).event, 'open')
})
test('Die Browserdateien sind versioniert, komprimiert und isoliert', { skip: !engine }, async (t) => {
  const { port } = await relay(t, 5505)
  const load = (path: string, encoding = 'br') =>
    new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) =>
      get({ host: '127.0.0.1', port, path, headers: { 'accept-encoding': encoding } }, async (res) => {
        const chunks = []
        for await (const c of res) chunks.push(c)
        resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks).toString() })
      }).on('error', reject),
    )
  const page = await load('/')
  assert.equal(page.headers['cache-control'], 'no-cache')
  assert.match(String(page.headers['content-security-policy']), /frame-ancestors http:\/\/localhost:5503$/)
  assert.doesNotMatch(page.body, /ENGINE\/|APP\/|DESKTOP_ORIGIN/)
  const paths = [...page.body.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1])
  assert.ok(paths.length > 8)
  for (const path of paths) {
    const file = await load(path)
    assert.equal(file.status, 200, path)
    assert.match(String(file.headers['cache-control']), /immutable/, path)
    assert.equal(file.headers['content-encoding'], 'br', path)
    assert.equal(file.headers['cross-origin-embedder-policy'], 'require-corp')
  }
  const script = paths.find((p) => p.endsWith('engine.js'))!
  assert.equal((await load(script, 'gzip')).headers['content-encoding'], 'gzip')
  // Firefox fails several workers that load the script at once when it has these
  for (const name of ['accept-ranges', 'etag', 'last-modified'])
    assert.equal((await load(script)).headers[name], undefined, name)
  const data = await load(paths.find((p) => p.endsWith('engine.data'))!)
  assert.equal(data.headers['use-as-dictionary'], 'match="/engine/*/engine.data"')
  assert.equal((await load('/engine/THIRD_PARTY_NOTICES.txt')).status, 200)
  for (const path of [
    '/release',
    '/engine/000000000000/engine.js',
    '/../package.json',
    '/%2e%2e/package.json',
    '/engine/%zz',
  ])
    assert.ok((await load(path)).status >= 400, path)
})
test(
  'Das Relay erreicht die eigenen öffentlichen Adressen und die der Betreiberliste nicht',
  { skip: !engine, timeout: 20000 },
  async (t) => {
    const lookup = t.mock.method(dns, 'lookup', (async (name: string) => [
      { address: name === 'os.eigen.example' ? '93.184.216.34' : '93.184.216.99', family: 4 },
      { address: '2606:2800:220:1::34', family: 6 },
    ]) as unknown as typeof dns.lookup)
    const { connect } = await relay(t, 5525, {
      RELAY_BLOCK: '198.41.0.4, 2001:4860:4860::/48',
      OIDC_ISSUER: 'https://os.eigen.example/x',
    })
    assert.ok(lookup.mock.calls.some((c) => c.arguments[0] === 'os.eigen.example'))
    const { ws, event } = await connect()
    assert.equal(event, 'open')
    let id = 1
    for (const host of [
      '93.184.216.34',
      '::ffff:93.184.216.34',
      '2606:2800:220:1::34',
      '198.41.0.4',
      '2001:4860:4860::8888',
      'os.eigen.example',
    ])
      assert.equal(await target(ws, id++, host), blocked, host)
    // Any other public address stays reachable
    const open = tcp.connect
    t.mock.method(tcp, 'connect', ((to: tcp.NetConnectOpts) =>
      'host' in to && to.host === '93.184.216.35'
        ? open({ port: 9, host: '127.0.0.1' })
        : open(to)) as typeof open)
    assert.notEqual(await target(ws, id++, '93.184.216.35'), blocked)
    ws.close()
  },
)
test('Viele Verbindungen eines Kontos kosten eine Prüfung', { skip: !engine, timeout: 20000 }, async (t) => {
  const { connect, db, user } = await relay(t, 5535)
  const open = await Promise.all(Array.from({ length: 12 }, () => connect()))
  assert.ok(open.every((c) => c.event === 'open'))
  let asked = 0
  const { get } = db
  db.get = (async (kind: string, key: string) => {
    asked++
    return get(kind, key)
  }) as typeof get
  await new Promise((r) => setTimeout(r, 5500))
  assert.ok(asked > 0 && asked <= 4, 'Abfragen: ' + asked)
  await db.change<Account, void>('account', user.id, (a) => {
    delete a.installed.browser
  })
  await Promise.all(open.map((c) => once(c.ws, 'close')))
})
