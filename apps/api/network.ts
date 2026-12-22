import { createServer, request } from 'node:http'
import { WebSocketServer, createWebSocketStream } from 'ws'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { readFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { isIP } from 'node:net'
import dns from 'node:dns/promises'
import { extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { ensure, token, type DB, type Env } from './db.ts'
import { demand, number, SetupError } from './env.ts'
import { typeOf } from './static.ts'
import type { Config, Account, Release } from '../../packages/contracts/index.ts'
import type { Socket } from 'node:net'
type User = { login: string; id: string; session: string }
const vendor = '.vendor/browser/'
const immutable = 'public, max-age=31536000, immutable'
// A window uses three connections.
const socketsPerUser = 24
// The page and its scripts, compressed once at the start. Everything else is a file.
async function frontend() {
  const [version] = (await readFile(vendor + 'release', 'utf8')).split(' ')
  const source = new Map<string, Buffer>()
  for (const [folder, prefix] of [
    ['apps/browser-lite', ''],
    [vendor + 'lib', 'lib/'],
    [vendor + 'lib/assets', 'lib/assets/'],
  ])
    for (const e of await readdir(folder, { withFileTypes: true }))
      if (e.isFile() && ['.js', '.css', '.woff2'].includes(extname(e.name)))
        source.set(prefix + e.name, await readFile(resolve(folder, e.name)))
  const digest = createHash('sha256')
  for (const [name, body] of [...source].sort(([a], [b]) => (a < b ? -1 : 1)))
    digest.update(name).update(body)
  const base = '/app/' + digest.digest('hex').slice(0, 12) + '/',
    engine = '/engine/' + version + '/'
  const files = new Map(
    [...source].map(([name, body]) => [
      base + name,
      {
        type: typeOf(name),
        body,
        // Fonts are compressed already
        ...(!name.endsWith('.woff2') && { br: brotliCompressSync(body), gzip: gzipSync(body) }),
      },
    ]),
  )
  // Every thread of the engine loads this script. Firefox fails some of them, and the engine hangs, when several
  // take it from its cache at once and the answer allows byte ranges like that of a file.
  const [body, br, gzip] = await Promise.all(
    ['', '.br', '.gz'].map((end) => readFile(vendor + 'engine/engine.js' + end)),
  )
  files.set(engine + 'engine.js', { type: 'text/javascript; charset=utf-8', body, br, gzip })
  const modules = [...source.keys()].filter((n) => !n.includes('/') && n.endsWith('.js'))
  async function page(name: string, origin: string) {
    return (await readFile('apps/browser-lite/' + name, 'utf8'))
      .replaceAll('DESKTOP_ORIGIN', origin)
      .replaceAll('ENGINE/', engine)
      .replaceAll('APP/', base)
      .replace(
        '<!-- modules -->',
        [
          'lib/index.js',
          ...modules.filter((m) => !['check.js', 'clear.js', 'preload.js', 'warm.js'].includes(m)),
        ]
          .map((m) => `<link rel="modulepreload" href="${base + m}" />`)
          .join(''),
      )
  }
  return { version, files, page }
}
export async function network(
  app: FastifyInstance,
  env: Env,
  cfg: Config,
  origin: string,
  db: DB,
  identify: (req: FastifyRequest) => Promise<User>,
) {
  const listed = z.array(
    z.object({
      name: z.string().regex(/^[a-zA-Z0-9_-]+$/),
      url: z.url({ protocol: /^https?$/ }),
      users: z.array(z.string()),
      apps: z.array(z.string()).default([]),
    }),
  )
  let services: z.infer<typeof listed>
  try {
    services = listed.parse(JSON.parse(env.SERVICES || '[]'))
  } catch (e) {
    const at = e instanceof z.ZodError && e.issues[0]?.path.join('.')
    throw new SetupError('SERVICES: ' + (at ? 'falscher Wert bei ' + at : 'kein gültiges JSON-Array'))
  }
  const allowed = (accountId: string) =>
    services.filter((s) => s.users.includes(accountId) && env.GATEWAY && env.GATEWAY_SECRET)
  const names = (accountId: string) => allowed(accountId).map((s) => s.name)
  // What an account may move within an hour. Whoever used that up goes on at the average speed.
  const hourly = number(env, 'RELAY_MB', 4096) * 1048576
  const accounts = new Map<string, { left: number; at: number }>()
  const tickets = new Map<string, { user: User; expires: number; service?: string; pid: string }>()
  type Use = {
    user: string
    session: string
    pid: string
    seen: number
    held: boolean
    privateMode: boolean
  }
  const active = new Map<Socket, Use>()
  /** Counts what went through and holds the connection while its account has nothing left. */
  function count(socket: Socket, g: Use, least = 0) {
    const seen = socket.bytesRead + socket.bytesWritten
    let account = accounts.get(g.user)
    if (seen > g.seen && !account) accounts.set(g.user, (account = { left: hourly, at: Date.now() }))
    if (account) account.left -= seen - g.seen
    g.seen = seen
    const hold = !!account && account.left < least
    if (hold === g.held) return
    g.held = hold
    // The relay reads from the websites no faster than this end takes it
    if (hold) {
      socket.cork()
      socket.pause()
    } else {
      socket.uncork()
      socket.resume()
      // With little left only what waited goes out
      setImmediate(() => count(socket, g, hourly / 3600))
    }
  }
  const meter = setInterval(() => {
    const now = Date.now(),
      rate = hourly / 3600000
    for (const [id, a] of accounts) {
      // After five seconds of silence the browser would take the connection for dead
      a.left = Math.min(hourly, Math.max(a.left, -5000 * rate) + (now - a.at) * rate)
      a.at = now
      if (a.left === hourly) accounts.delete(id)
    }
    for (const [socket, g] of active) count(socket, g)
  }, 250)
  meter.unref()
  const clean = setInterval(() => {
    for (const [t, g] of tickets) if (g.expires < Date.now()) tickets.delete(t)
  }, 30000)
  clean.unref()
  /** Ends the connections of a session with it, whatever the client does. One look for all of its connections. */
  async function check(session: string) {
    const mine = () => [...active].filter(([, g]) => g.session === session)
    const [[, { user }]] = mine()
    const [found, account] = await Promise.all([
      db.get<{ expires: number }>('session', session),
      db.get<Pick<Account, 'installed'>>('account', user),
    ]).catch(() => [])
    for (const [socket, g] of mine())
      if (
        !found ||
        found.expires < Date.now() ||
        !account?.installed.browser ||
        (g.privateMode && !account.installed.private) ||
        socket.readableLength > 16777216
      )
        socket.destroy()
  }
  let checking = false
  const guard = setInterval(async () => {
    if (checking) return
    checking = true
    const sessions = [...new Set([...active.values()].map((g) => g.session))]
    // A few at a time, the other requests need the database too.
    while (sessions.length)
      await Promise.all(
        sessions.splice(0, 5).map((s) => [...active.values()].some((g) => g.session === s) && check(s)),
      )
    checking = false
  }, 5000)
  guard.unref()
  app.post('/api/v1/ticket', async (req) => {
    const u = await identify(req),
      account = await db.get<Account>('account', u.id)
    const { service, pid } = z.object({ service: z.string().optional(), pid: z.uuid() }).parse(req.body)
    ensure(
      cfg.engine &&
        account?.installed.browser &&
        (!service || (account.installed.private && names(u.id).includes(service))),
    )
    const key = token()
    tickets.set(key, { user: u, expires: Date.now() + 15000, service, pid })
    return { token: key, url: allowed(u.id).find((s) => s.name === service)?.url }
  })
  app.post('/api/v1/disconnect', async (req) => {
    const u = await identify(req),
      pid = z.object({ pid: z.uuid() }).parse(req.body).pid
    for (const [key, g] of tickets) if (g.pid === pid && g.user.session === u.session) tickets.delete(key)
    for (const [socket, g] of active) if (g.pid === pid && g.session === u.session) socket.destroy()
    return {}
  })
  app.post('/api/v1/service', async (req) => {
    const u = await identify(req),
      a = await db.get<Account>('account', u.id)
    const { name, id } = z.object({ name: z.string(), id: z.string() }).parse(req.body)
    const s = allowed(u.id).find((s) => s.name === name && s.apps.includes(id))
    ensure(a?.installed.private && s && a.installed[id])
    const r = await db.get<Release>('release', a.installed[id])
    ensure(r?.manifest.permissions.includes('services.request') && r.status === 'approved')
    const response = await fetch(env.GATEWAY + '/read/' + s.name, {
      headers: { Authorization: 'Bearer ' + env.GATEWAY_SECRET },
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
    })
    ensure(response.ok, 'Dienst nicht erreichbar', 502)
    return { text: await response.text() }
  })
  async function authorize(key: string, socket: Socket, privateMode: boolean) {
    const g = tickets.get(key)
    tickets.delete(key)
    if (
      !g ||
      !!g.service !== privateMode ||
      g.expires < Date.now() ||
      !(await db.get('session', g.user.session)) ||
      socket.destroyed ||
      [...active.values()].filter((s) => s.user === g.user.id).length >= socketsPerUser
    )
      return
    active.set(socket, {
      user: g.user.id,
      session: g.user.session,
      pid: g.pid,
      seen: 0,
      held: false,
      privateMode,
    })
    socket.once('close', () => active.delete(socket))
    return g
  }
  let own: ReturnType<typeof setInterval> | undefined
  const servers: ReturnType<typeof createServer>[] = [],
    relays: { close: () => Promise<void> }[] = []
  const lite = cfg.engine
    ? await frontend().catch(() => {
        console.error('Browser Lite ist unvollständig. Bitte npm run browser-lite ausführen.')
        return null
      })
    : null
  if (!lite) cfg.engine = false
  else {
    const include = (path: string) =>
      import(pathToFileURL(resolve('.vendor/source/packages/server/dist/' + path + '.js')).href)
    const { createRelay } = await include('index'),
      { serveStatic } = await include('static')
    // The relay reaches public addresses only. The ones of this server are public too, but behind them may be
    // services that just an outer firewall protects.
    const { default: ipaddr } = await import(
      pathToFileURL(resolve('.vendor/source/node_modules/ipaddr.js/lib/ipaddr.js')).href
    )
    type Range = [{ kind: () => string }, number]
    const range = (address: { kind: () => string }): Range => [address, address.kind() === 'ipv6' ? 128 : 32]
    const refused = new Map<string, Range[]>()
    for (const v of (env.RELAY_BLOCK || '').split(',').map((v) => v.trim())) {
      if (!v) continue
      demand(ipaddr.isValid(v) || ipaddr.isValidCIDR(v), 'RELAY_BLOCK: keine Adresse: „' + v + '“')
      refused.set(v, [v.includes('/') ? ipaddr.parseCIDR(v) : range(ipaddr.process(v))])
    }
    const hosts = [origin, cfg.apps, cfg.browser, cfg.privateBrowser, env.OIDC_ISSUER]
      .flatMap((v) => (v ? new URL(v).hostname : []))
      .filter((name) => name !== 'localhost')
    /** Looks up the own names again. If that fails, what was known about a name still counts. */
    async function refuse() {
      await Promise.all(
        [...new Set(hosts)].map(async (name) => {
          const found = await dns.lookup(name, { all: true }).catch(() => null)
          if (found)
            refused.set(
              name,
              found.map(({ address }) => range(ipaddr.process(address))),
            )
        }),
      )
      const all = [...refused.values()].flat()
      for (const [type, kind] of [
        [ipaddr.IPv4, 'ipv4'],
        [ipaddr.IPv6, 'ipv6'],
      ])
        type.prototype.SpecialRanges.refused = all.filter(([address]) => address.kind() === kind)
    }
    await Promise.race([refuse(), new Promise((resolve) => setTimeout(resolve, 5000).unref())])
    own = setInterval(refuse, 60000)
    own.unref()
    for (const privateMode of [false, true]) {
      const hostOrigin = privateMode ? cfg.privateBrowser : cfg.browser
      const csp =
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self' " +
        hostOrigin.replace(/^http/, 'ws') +
        "; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors " +
        origin
      const server = createServer(async (req, res) => {
        try {
          res.setHeader('Content-Security-Policy', csp)
          res.setHeader('X-Content-Type-Options', 'nosniff')
          res.setHeader('Referrer-Policy', 'no-referrer')
          const path = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname)
          const page = { '/': 'index.html', '/clear': 'clear.html', '/preload': 'preload.html' }[path]
          const file = lite.files.get(path)
          if (page || file) {
            const accepted = String(req.headers['accept-encoding'] || '')
            const encoding = file && (['br', 'gzip'] as const).find((e) => file[e] && accepted.includes(e))
            const body = file ? file[encoding || 'body']! : Buffer.from(await lite.page(page!, origin))
            res.writeHead(200, {
              'Content-Type': file ? file.type : 'text/html; charset=utf-8',
              'Content-Length': body.length,
              'Cache-Control': file ? immutable : 'no-cache',
              'Cross-Origin-Embedder-Policy': 'require-corp',
              'Cross-Origin-Opener-Policy': 'same-origin',
              'Cross-Origin-Resource-Policy': 'cross-origin',
              // A process of its own: otherwise the desktop on the same site waits for every page
              'Origin-Agent-Cluster': '?1',
              ...(file && { Vary: 'Accept-Encoding' }),
              ...(encoding && { 'Content-Encoding': encoding }),
            })
            res.end(req.method === 'HEAD' ? undefined : body)
            return
          }
          const [, version, name] = path.match(/^\/engine\/([0-9a-f]{12})\/(.+)$/) || []
          if (version) {
            // Every engine file is the dictionary for the same file of the next version.
            const known = version === lite.version ? 'engine' : 'engine-old/' + version
            if (
              await serveStatic(req, res, vendor + known, {
                urlPath: '/' + name,
                corp: 'cross-origin',
                cacheControl: immutable,
                useAsDictionary: () => (/^[\w./-]+$/.test(name) ? `match="/engine/*/${name}"` : undefined),
              })
            )
              return
          } else if (
            /^\/((|media-|download-)sw\.js|LICENSE\.txt|engine\/THIRD_PARTY_NOTICES\.txt)$/.test(path) &&
            (await serveStatic(req, res, vendor, { urlPath: path, corp: 'cross-origin' }))
          )
            return
          res.writeHead(404).end()
        } catch {
          if (res.headersSent) res.destroy()
          else res.writeHead(400).end()
        }
      })
      const relay = privateMode
        ? null
        : createRelay({
            hosts: [new URL(hostOrigin).hostname],
            allowedOrigins: [hostOrigin],
            // Many people may share an address. The limit per account is in authorize.
            policy: { idleTimeoutMs: 1800000, streamsPerConnection: 48, connectionsPerIp: 256 },
            clientAddress: (req: import('node:http').IncomingMessage) =>
              (env.TRUST_PROXY === 'true' &&
                String(req.headers['x-forwarded-for'] || '')
                  .split(',')
                  .at(-1)
                  ?.trim()) ||
              req.socket.remoteAddress ||
              '',
            authorize: async (req: import('node:http').IncomingMessage) => {
              const encoded = req.headers['sec-websocket-protocol']?.match(/bl-token\.([\w-]+)/)?.[1] || ''
              return !!(await authorize(Buffer.from(encoded, 'base64url').toString(), req.socket, false))
            },
          })
      if (relay) relays.push(relay)
      const sockets = new WebSocketServer({
        noServer: true,
        maxPayload: 1024 * 1024,
        handleProtocols: () => 'bos',
      })
      server.on('upgrade', async (req, socket, head) => {
        socket.on('error', () => socket.destroy())
        try {
          if (req.headers.origin !== hostOrigin) return socket.destroy()
          if (relay) {
            if (!relay.handleUpgrade(req, socket, head)) socket.destroy()
            return
          }
          const key = req.headers['sec-websocket-protocol']?.match(/ticket\.([a-f0-9]+)/)?.[1]
          const g = key && (await authorize(key, socket as Socket, true))
          if (!g || !g.service || !names(g.user.id).includes(g.service)) return socket.destroy()
          const conn = request(env.GATEWAY!, {
            method: 'CONNECT',
            path: g.service,
            headers: { Authorization: 'Bearer ' + env.GATEWAY_SECRET },
          })
          conn.on('error', () => socket.destroy())
          conn.on('connect', (response, remote) => {
            if (response.statusCode !== 200 || socket.destroyed) {
              remote.destroy()
              socket.destroy()
              return
            }
            sockets.handleUpgrade(req, socket, head, (ws) => {
              const stream = createWebSocketStream(ws)
              stream.on('error', () => remote.destroy())
              remote.on('error', () => stream.destroy())
              stream.on('close', () => remote.destroy())
              remote.on('close', () => stream.destroy())
              remote.pipe(stream).pipe(remote)
            })
          })
          conn.end()
        } catch {
          socket.destroy()
        }
      })
      servers.push(server)
    }
  }
  return {
    names,
    async listen(host: string, port: number) {
      for (const [i, s] of servers.entries())
        await new Promise<void>((ok, fail) => s.once('error', fail).listen(port + i, host, ok))
    },
    async close() {
      clearInterval(clean)
      clearInterval(guard)
      clearInterval(own)
      clearInterval(meter)
      for (const socket of active.keys()) socket.destroy()
      for (const r of relays) await r.close()
      for (const s of servers) s.close()
    },
  }
}
