import { createServer, request } from 'node:http'
import { WebSocketServer, createWebSocketStream } from 'ws'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { ensure, token, type DB, type Env } from './db.ts'
import type { Config, Account, Release } from '../../packages/contracts/index.ts'
import type { Duplex } from 'node:stream'
type User = { login: string; id: string; session: string }
export async function network(
  app: FastifyInstance,
  env: Env,
  cfg: Config,
  origin: string,
  db: DB,
  identify: (req: FastifyRequest) => Promise<User>,
) {
  const services = z
    .array(
      z.object({
        name: z.string().regex(/^[a-zA-Z0-9_-]+$/),
        url: z.url({ protocol: /^https?$/ }),
        users: z.array(z.string()),
        apps: z.array(z.string()).default([]),
      }),
    )
    .parse(JSON.parse(env.SERVICES || '[]'))
  const allowed = (accountId: string) =>
    services.filter((s) => s.users.includes(accountId) && env.GATEWAY && env.GATEWAY_SECRET)
  const names = (accountId: string) => allowed(accountId).map((s) => s.name)
  const tickets = new Map<string, { user: User; expires: number; service?: string; pid: string }>()
  const active = new Map<Duplex, { session: string; pid: string }>()
  const clean = setInterval(() => {
    for (const [t, g] of tickets) if (g.expires < Date.now()) tickets.delete(t)
  }, 30000)
  clean.unref()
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
  async function authorize(key: string, socket: Duplex, privateMode: boolean) {
    const g = tickets.get(key)
    tickets.delete(key)
    if (
      !g ||
      !!g.service !== privateMode ||
      g.expires < Date.now() ||
      !(await db.get('session', g.user.session))
    )
      return
    active.set(socket, { session: g.user.session, pid: g.pid })
    const end = Date.now() + 30 * 60 * 1000
    const timer = setInterval(async () => {
      try {
        const session = await db.get<{ expires: number }>('session', g.user.session)
        const a = await db.get<Account>('account', g.user.id)
        if (
          Date.now() > end ||
          ('bytesRead' in socket &&
            Number(socket.bytesRead) + Number((socket as import('node:net').Socket).bytesWritten) >
              256 * 1024 * 1024) ||
          !session ||
          session.expires < Date.now() ||
          !a?.installed.browser ||
          (privateMode && !a.installed.private) ||
          socket.readableLength > 16777216
        )
          socket.destroy()
      } catch {
        socket.destroy()
      }
    }, 5000)
    socket.once('close', () => {
      clearInterval(timer)
      active.delete(socket)
    })
    return g
  }
  const servers: ReturnType<typeof createServer>[] = [],
    relays: { close: () => Promise<void> }[] = []
  if (cfg.engine) {
    const include = (path: string) =>
      import(pathToFileURL(resolve('.vendor/source/packages/server/dist/' + path + '.js')).href)
    const { createRelay } = await include('index'),
      { serveStatic } = await include('static')
    for (const privateMode of [false, true]) {
      const hostOrigin = privateMode ? cfg.privateBrowser : cfg.browser
      const server = createServer(async (req, res) => {
        try {
          res.setHeader(
            'Content-Security-Policy',
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' " +
              hostOrigin.replace(/^http/, 'ws') +
              "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors " +
              origin,
          )
          if (req.url === '/') {
            res.writeHead(200, {
              'Content-Type': 'text/html; charset=utf-8',
              'Cross-Origin-Embedder-Policy': 'require-corp',
              'Cross-Origin-Opener-Policy': 'same-origin',
              'Cross-Origin-Resource-Policy': 'cross-origin',
            })
            res.end(
              (await readFile('apps/browser-lite/index.html', 'utf8')).replace('DESKTOP_ORIGIN', origin),
            )
            return
          }
          if (
            await serveStatic(req, res, req.url === '/adapter.js' ? 'apps/browser-lite' : '.vendor/browser', {
              corp: 'cross-origin',
            })
          )
            return
          res.writeHead(404).end()
        } catch {
          res.destroy()
        }
      })
      const relay = privateMode
        ? null
        : createRelay({
            hosts: [new URL(hostOrigin).hostname],
            allowedOrigins: [hostOrigin],
            policy: { idleTimeoutMs: 90000, streamsPerConnection: 48, connectionsPerIp: 32 },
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
          const g = key && (await authorize(key, socket, true))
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
      for (const socket of active.keys()) socket.destroy()
      for (const r of relays) await r.close()
      for (const s of servers) s.close()
    },
  }
}
