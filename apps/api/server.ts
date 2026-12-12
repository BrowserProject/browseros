import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import serve from '@fastify/static'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'
import { connect, ensure, token, hash, type Env } from './db.ts'
import { apply, type RecordData } from './actions.ts'
import { auth } from './auth.ts'
import { store } from './store.ts'
import { type Release, type Config, type Result, maxFile } from '../../packages/contracts/index.ts'
import { network } from './network.ts'
function parseCommand(header: unknown): unknown {
  try {
    return JSON.parse(decodeURIComponent(String(header)))
  } catch {
    throw Object.assign(Error('Ungültiger Datei-Befehl'), { statusCode: 400 })
  }
}
export async function build(env: Env) {
  const port = Number(env.PORT || 5173)
  const origin = env.ORIGIN || 'http://localhost:' + port
  const mode = z.enum(['dev', 'self', 'hosted']).parse(env.MODE || 'dev')
  const config: Config = {
    mode,
    registration: mode === 'dev' || env.REGISTRATION === 'true',
    oidc: !!env.OIDC_ISSUER,
    apps: env.APP_ORIGIN || 'http://localhost:' + (port + 1),
    browser: env.BROWSER_ORIGIN || 'http://localhost:' + (port + 2),
    privateBrowser: env.PRIVATE_ORIGIN || 'http://localhost:' + (port + 3),
    engine: existsSync('.vendor/browser/engine/engine.wasm') && env.ENGINE !== 'off',
  }
  const origins = [origin, config.apps, config.browser, config.privateBrowser]
  ensure(
    new Set(origins).size === 4 && origins.every((v) => new URL(v).origin === v),
    'Separate Origins erforderlich',
  )
  if (mode !== 'dev')
    ensure(
      origins.every((v) => v.startsWith('https://')) && env.SIGNING_KEY && env.SIGNING_KEY.length >= 32,
      'HTTPS und Signaturschlüssel erforderlich',
    )
  if (mode === 'hosted')
    ensure(config.oidc && env.DATABASE_URL && env.S3_BUCKET, 'Hosted benötigt OIDC, PostgreSQL und S3')
  if (mode !== 'dev') ensure(config.oidc, 'OIDC für den Serverbetrieb erforderlich')
  const db = await connect(env)
  const quota = Number(env.QUOTA_MB || 512) * 1048576
  await db.insert('key', 'dev', token())
  const packages = store(db, env.SIGNING_KEY || (await db.get<string>('key', 'dev'))!, origin)
  await packages.submit(
    await readFile('dist/notes.bosapp'),
    'system',
    'BrowserOS',
    'Texte und Markdown in einer schlanken, gelben Notiz bearbeiten.',
    true,
  )
  const app = Fastify({
    bodyLimit: maxFile + 4096,
    trustProxy: env.TRUST_PROXY === 'true' ? (_ip: string, n: number) => n === 0 : false,
  })
  await app.register(cookie)
  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
    keyGenerator: (r) => r.ip + (r.url === '/api/v1/session' ? 'auth' : ''),
  })
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) =>
    done(null, body),
  )
  app.setErrorHandler((e: Error & { statusCode?: number }, _req, res) => {
    const code = e instanceof z.ZodError ? 400 : e.statusCode || 500
    if (code === 500) console.error(e.message)
    res.status(code).send({
      error: code >= 500 ? 'Serverfehler' : e instanceof z.ZodError ? 'Ungültige Eingabe' : e.message,
    })
  })
  app.addHook('onRequest', async (req, res) => {
    res.headers({
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: " +
        config.apps +
        "; media-src 'self' blob:; frame-src " +
        origins.slice(1).join(' ') +
        "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
    })
    if (
      mode === 'dev' &&
      req.url === '/' &&
      req.headers.host === '127.0.0.1:' + port &&
      new URL(origin).hostname === 'localhost'
    )
      return res.redirect(origin)
    if (req.url.startsWith('/api/')) res.header('Cache-Control', 'no-store')
    if (req.method === 'POST') ensure(req.headers['x-browseros'] === '1' && req.headers.origin === origin)
  })
  const { identify, devices } = auth(app, db, env, config, origin)
  const net = await network(app, env, config, origin, db, identify)
  app.get('/health', async () => ({ ok: true }))
  app.get('/api/v1/config', async () => config)
  app.get('/api/v1/state', async (req) => {
    const user = await identify(req)
    const account = await db.get<RecordData>('account', user.id)
    ensure(account)
    const { ops, ...rest } = account
    const catalog = (await packages.catalog())
      .filter((r) => r.status === 'approved' || r.author === user.id || user.review)
      .map((r) => ({ ...r, reports: user.review ? r.reports : [], reviewer: undefined }))
    return {
      ...rest,
      config,
      catalog,
      review: user.review,
      sessions: await devices(user),
      quota,
      services: net.names(user.id),
    }
  })
  const listeners = new Map<string, Set<() => void>>()
  function notify(id?: string) {
    for (const [key, list] of listeners) if (!id || id === key) for (const send of list) send()
  }
  app.get('/api/v1/events', async (req, res) => {
    const user = await identify(req)
    res.hijack()
    res.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    })
    const send = () => res.raw.write('data: sync\n\n')
    const group = listeners.get(user.id) || new Set<() => void>()
    listeners.set(user.id, group)
    group.add(send)
    send()
    const heartbeat = setInterval(send, 30000)
    res.raw.on('close', () => {
      clearInterval(heartbeat)
      group.delete(send)
      if (!group.size) listeners.delete(user.id)
    })
  })
  app.get('/api/v1/file/:id', async (req, res) => {
    const user = await identify(req)
    const a = await db.get<RecordData>('account', user.id)
    const i = a?.items.find((i) => i.id === (req.params as { id: string }).id)
    ensure(i && !i.folder, 'Datei fehlt', 404)
    const rev = Number((req.query as { rev?: string }).rev)
    const version = rev && rev !== i.rev ? i.history.find((h) => h.rev === rev) : i
    ensure(version, 'Version fehlt', 404)
    res.header('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(i.name))
    return res.type('application/octet-stream').send(await db.read(version.hash))
  })
  app.post('/api/v1/action', async (req) => {
    const u = await identify(req),
      body = req.body
    if (req.headers['x-account-id']) ensure(req.headers['x-account-id'] === u.id, 'Konto gewechselt', 409)
    const op = z.uuid().parse(req.headers['x-request-id'])
    const binary = Buffer.isBuffer(body)
    const cmd = binary ? parseCommand(req.headers['x-command']) : body
    const type = z.object({ type: z.string() }).parse(cmd).type
    ensure((type === 'write') === binary, 'Datenformat falsch', 400)
    const blob = binary ? { size: body.length, hash: hash(body) } : undefined
    if (binary) {
      ensure(body.length <= Math.min(maxFile, quota), 'Datei zu groß', 413)
      const account = await db.get<RecordData>('account', u.id)
      ensure(account)
      if (Object.hasOwn(account.ops, op)) return account.ops[op]
      // Validate against a disposable snapshot before writing any immutable object.
      apply(account, op, cmd, quota, [], blob)
      await db.put(body)
    }
    const releases = ['install', 'storage'].includes(type) ? await packages.catalog() : []
    const result = await db.change<RecordData, Result>('account', u.id, (a) =>
      apply(a, op, cmd, quota, releases, blob),
    )
    notify(u.id)
    return result
  })
  app.post('/api/v1/submit', { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req) => {
    const user = await identify(req)
    ensure(!user.guest && Buffer.isBuffer(req.body))
    const description = z
      .string()
      .trim()
      .min(5)
      .max(1600)
      .parse(decodeURIComponent(String(req.headers['x-description'] || '')))
    await packages.submit(req.body, user.id, user.name, description)
    notify()
    return {}
  })
  app.get('/api/v1/package/:hash', async (req, res) => {
    const u = await identify(req),
      r = await db.get<Release>('release', (req.params as { hash: string }).hash)
    ensure(r && (u.review || u.id === r.author || r.status === 'approved'))
    return res
      .header('Content-Disposition', 'attachment; filename="app.bosapp"')
      .type('application/octet-stream')
      .send(await db.read(r.hash))
  })
  app.post('/api/v1/review', async (req) => {
    const user = await identify(req)
    const { hash, status, reason } = z
      .object({
        hash: z.string().length(64),
        status: z.enum(['approved', 'rejected', 'blocked', 'report']),
        reason: z.string().trim().min(2).max(400),
      })
      .parse(req.body)
    ensure(!user.guest)
    if (status === 'report')
      await db.change<Release, void>('release', hash, (r) => {
        r.reports = [user.name + ': ' + reason, ...r.reports].slice(0, 50)
      })
    else {
      ensure(user.review)
      await packages.review(hash, user.id, status, reason)
    }
    notify()
    return {}
  })
  if (existsSync('apps/desktop/dist')) await app.register(serve, { root: resolve('apps/desktop/dist') })
  async function close() {
    await Promise.all([app.close(), packages.server.close(), net.close()])
    await db.close()
  }
  return { app, packages, net, db, close, port }
}
