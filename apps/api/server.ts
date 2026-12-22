import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { connect, ensure, token, hash, type Env } from './db.ts'
import { apply } from './actions.ts'
import { demand, number } from './env.ts'
import { auth, type Auth } from './auth.ts'
import { store } from './store.ts'
import { live } from './live.ts'
import { accountStore } from './accounts.ts'
import { bodies, limiter } from './limit.ts'
import { logger, describe } from './log.ts'
import { assets, typeOf, unchanged } from './static.ts'
import { type Release, type Config, type Result, maxFile } from '../../packages/contracts/index.ts'
import { ext } from '../../packages/files/index.ts'
import { network } from './network.ts'
const media: Record<string, string> = {
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
}
declare module 'fastify' {
  interface FastifyRequest {
    user?: Auth
  }
}
function parseCommand(header: unknown): unknown {
  try {
    return JSON.parse(decodeURIComponent(String(header)))
  } catch {
    throw Object.assign(Error('Ungültiger Datei-Befehl'), { statusCode: 400 })
  }
}
const isApi = (req: FastifyRequest) => !!req.routeOptions.url?.startsWith('/api/')
export async function build(env: Env) {
  const port = number(env, 'PORT', 5173)
  const origin = env.ORIGIN || 'http://localhost:' + port
  const mode = (env.MODE || 'dev') as Config['mode']
  demand(
    ['dev', 'self', 'hosted'].includes(mode),
    'MODE: dev, self oder hosted erwartet, nicht „' + mode + '“',
  )
  const config: Config = {
    mode,
    registration: mode === 'dev' || env.REGISTRATION === 'true',
    oidc: !!env.OIDC_ISSUER,
    apps: env.APP_ORIGIN || 'http://localhost:' + (port + 1),
    browser: env.BROWSER_ORIGIN || 'http://localhost:' + (port + 2),
    privateBrowser: env.PRIVATE_ORIGIN || 'http://localhost:' + (port + 3),
    engine: existsSync('.vendor/browser/engine/engine.wasm') && env.ENGINE !== 'off',
    version: /type="module"[^>]* src="(\/assets\/[^"]+)"/.exec(
      await readFile('apps/desktop/dist/index.html', 'utf8').catch(() => ''),
    )?.[1],
  }
  const origins = [origin, config.apps, config.browser, config.privateBrowser]
  const names = ['ORIGIN', 'APP_ORIGIN', 'BROWSER_ORIGIN', 'PRIVATE_ORIGIN']
  for (const [i, v] of origins.entries()) {
    demand(
      URL.canParse(v) && new URL(v).origin === v,
      names[i] + ': keine Adresse wie https://name: „' + v + '“',
    )
    demand(mode === 'dev' || v.startsWith('https://'), names[i] + ': https:// erforderlich')
  }
  demand(new Set(origins).size === 4, names.join(', ') + ' müssen verschieden sein')
  if (mode !== 'dev') {
    demand((env.SIGNING_KEY || '').length >= 32, 'SIGNING_KEY: mindestens 32 Zeichen erforderlich')
    demand(config.oidc, 'OIDC_ISSUER fehlt')
  }
  if (mode === 'hosted') demand(env.DATABASE_URL && env.S3_BUCKET, 'DATABASE_URL und S3_BUCKET fehlen')
  const quota = number(env, 'QUOTA_MB', 512) * 1048576,
    perAccount = number(env, 'RATE_ACCOUNT', 600),
    perAddress = number(env, 'RATE_ADDRESS', 1200)
  const log = logger(env)
  if (env.ENGINE === 'on' && !config.engine)
    log('warn', 'engine', { message: 'ENGINE=on, aber .vendor/browser/engine fehlt (npm run browser-lite)' })
  const db = await connect(env, log)
  // Requests per account and minute. One that moves a lot of data counts more than once.
  const requests = limiter(perAccount, 60),
    charge = (id: string, bytes: number) => requests.hit(id, Math.floor(bytes / 131072))
  const data = await accountStore(db, charge, log)
  await db.insert('key', 'dev', token())
  const packages = store(db, env.SIGNING_KEY || (await db.get<string>('key', 'dev'))!, origin, log)
  await packages.submit(
    await readFile('dist/notes.bosapp'),
    'system',
    'BrowserOS',
    'Texte und Markdown in einer schlanken, gelben Notiz bearbeiten.',
    true,
  )
  let closing = false
  const app = Fastify({
    // Everything but actions and packages is tiny.
    bodyLimit: 65536,
    // Longer than the two minutes a proxy keeps idle connections, otherwise it hits closed ones.
    keepAliveTimeout: 130000,
    requestTimeout: 300000,
    forceCloseConnections: 'idle',
    trustProxy: env.TRUST_PROXY === 'true' ? (_ip: string, n: number) => n === 0 : false,
  })
  await app.register(cookie)
  await app.register(rateLimit, {
    // Per address (IPv6: per /64), so that an office behind one address still fits. Accounts have their own.
    max: perAddress,
    timeWindow: '1 minute',
    // By the route that was found: the address may be written in many ways.
    allowList: (req) => !isApi(req),
    errorResponseBuilder: () =>
      Object.assign(Error('Zu viele Anfragen. Bitte kurz warten.'), { statusCode: 429 }),
  })
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: maxFile + 4096 },
    (_req, body, done) => done(null, body),
  )
  app.setErrorHandler((e: Error & { statusCode?: number; retry?: number }, req, res) => {
    const code = e instanceof z.ZodError ? 400 : e.statusCode || 500
    // While closing, abandoned requests may outlive the storage.
    if (code >= 500 && !closing)
      log('error', 'request', {
        method: req.method,
        route: req.routeOptions.url,
        status: code,
        ...describe(e),
      })
    // The limit per address has already set it.
    if ([429, 503].includes(code) && !res.hasHeader('Retry-After')) res.header('Retry-After', e.retry || 5)
    // The session ended elsewhere: its files must not stay in the browser cache.
    if (code === 401 && req.headers.cookie) res.header('Clear-Site-Data', '"cache"')
    res.code(code).send({
      error:
        code === 503
          ? 'Vorübergehend nicht erreichbar'
          : code >= 500
            ? 'Serverfehler'
            : e instanceof z.ZodError
              ? 'Ungültige Eingabe'
              : e.message,
    })
  })
  app.addHook('onResponse', async (req, res) => {
    const ms = Math.round(res.elapsedTime),
      wait = (req.query as { wait?: string }).wait
    if (ms > 3000 && !wait && req.routeOptions.url !== '/api/v1/events')
      log('warn', 'slow', { method: req.method, route: req.routeOptions.url, status: res.statusCode, ms })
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
    if (isApi(req)) res.header('Cache-Control', 'no-store')
    if (req.method === 'POST') ensure(req.headers['x-browseros'] === '1' && req.headers.origin === origin)
  })
  const updates = live(
    db,
    data,
    charge,
    packages,
    { config, quota, services: (id: string): string[] => net.names(id) },
    log,
  )
  const accounts = auth(app, db, data, requests, env, config, origin, updates.changed, log),
    { identify } = accounts
  const net = await network(app, env, config, origin, db, identify)
  updates.routes(app, identify)
  app.addHook('preClose', async () => updates.close())
  let checked: { at: number; result: Promise<boolean> } | undefined
  app.get('/health', async () => ({ ok: true }))
  // Ready means that database and object store answer; asked at most every five seconds.
  app.get('/health/ready', async (_req, res) => {
    if (!checked || checked.at < Date.now() - 5000)
      checked = {
        at: Date.now(),
        result: Promise.race([
          db.ready(),
          delay(4000, null, { ref: false }).then(() => {
            throw Error('Keine Antwort des Speichers')
          }),
        ]).then(
          () => true,
          (e) => {
            log('error', 'ready', describe(e))
            return false
          },
        ),
      }
    const ok = !closing && (await checked.result)
    return res.code(ok ? 200 : 503).send({ ok })
  })
  app.get('/api/v1/config', async () => config)
  // Bodies are held in memory for the hash and for JSON: signed-in users only, and 64 MB in total.
  const memory = bodies(),
    // Each leaves a note for a week, so that a repeated one is recognised.
    writes = limiter(50000, 86400),
    reports = limiter(20, 3600)
  const upload = {
    bodyLimit: maxFile + 4096,
    preParsing: async (req: FastifyRequest, res: FastifyReply, payload: Readable) => {
      // Not in onRequest: there it would run before the limit per address.
      req.user = await identify(req)
      // The parser accepts the type in any spelling, and everything that is not JSON is bytes or refused.
      const file = !/^\s*application\/json\b/i.test(String(req.headers['content-type'])),
        most = file ? maxFile + 4096 : 1.5 * 1048576,
        size = Number(req.headers['content-length'])
      ensure(size >= 0, 'Länge fehlt', 411)
      ensure(size <= most, 'Datei zu groß', 413)
      await memory.reserve(req.user.id, size, file, req.raw, res.raw)
      return payload
    },
  }
  app.get('/api/v1/file/:id', async (req, res) => {
    const user = await identify(req)
    const i = await data.file(user.id, (req.params as { id: string }).id)
    ensure(i && !i.folder, 'Datei fehlt', 404)
    const query = req.query as { rev?: string; v?: string },
      rev = Number(query.rev)
    const version = rev && rev !== i.rev ? i.history.find((h) => h.rev === rev) : i
    // After a restored backup the same number may stand for something else.
    ensure(version && (!query.v || version.hash?.slice(0, 16) === query.v), 'Version fehlt', 404)
    const { size, hash } = version,
      etag = '"' + (hash || 'empty') + '"',
      type = media[ext(i.name)] || typeOf(i.name)
    res.headers({
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(i.name),
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      // Only the hash names the content for good. The next person at this browser has another cookie.
      'Cache-Control':
        rev && query.v
          ? 'private, max-age=31536000, immutable'
          : rev
            ? 'private, max-age=60'
            : 'private, no-cache',
      Vary: 'Cookie',
      'Accept-Ranges': 'bytes',
    })
    res.type(/^(image|audio|video)\//.test(type) ? type : 'application/octet-stream')
    if (unchanged(req, res, etag)) return res.code(304).send()
    if (!hash) return res.send(Buffer.alloc(0))
    // Safari plays media only with byte ranges, everyone else needs them to jump.
    const asked = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''),
      current = req.headers['if-range']
    if (asked && (asked[1] || asked[2]) && (!current || current === etag)) {
      const start = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2])),
        end = asked[1] && asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1
      if (start > end)
        return res
          .code(416)
          .header('Content-Range', 'bytes */' + size)
          .send()
      res.code(206).headers({
        'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
        'Content-Length': end - start + 1,
      })
      charge(user.id, (end - start) / 16)
      return res.send(await db.open(hash, { start, end }))
    }
    // Reading and checking a file costs far less than the same amount of JSON.
    charge(user.id, size / 16)
    return res.header('Content-Length', size).send(await db.open(hash))
  })
  app.post('/api/v1/action', upload, async (req, res) => {
    const u = req.user!,
      body = req.body
    const op = z.uuid().parse(req.headers['x-request-id'])
    const binary = Buffer.isBuffer(body)
    const cmd = binary ? parseCommand(req.headers['x-command']) : body
    const type = z.object({ type: z.string() }).parse(cmd).type
    ensure((type === 'write') === binary, 'Datenformat falsch', 400)
    const blob = binary ? { size: body.length, hash: hash(body) } : undefined
    // The answer to a repeated request is kept: files may wait in a browser for days, other actions do not.
    const once = { key: u.id + '.' + op, expires: Date.now() + (binary ? 7 * 86400000 : 3600000) }
    if (binary) {
      ensure(body.length <= Math.min(maxFile, quota), 'Datei zu groß', 413)
      writes.check(u.id)
      writes.hit(u.id)
      const [known, account] = await Promise.all([db.get<{ result: Result }>('op', once.key), data.get(u.id)])
      if (known) return known.result
      charge(u.id, body.length / 16)
      // Checked before writing any immutable object; the outcome is thrown away.
      apply(account, cmd, quota, [], blob)
      await db.put(body)
    }
    const releases = ['install', 'storage'].includes(type) ? await packages.catalog() : []
    const result = await data.change(u.id, once, (a) => apply(a, cmd, quota, releases, blob))
    // After the answer, otherwise the device asks for the state it is about to receive.
    if (res.raw.destroyed) updates.changed(u.id)
    else res.raw.once('close', () => updates.changed(u.id))
    // Whoever names their revision gets the new state right away and saves a second request.
    const since = req.headers['x-since']
    if (!since) return result
    const state = updates.render(await updates.snapshot(u), String(since), !!req.headers['x-delta'])
    return updates.reply(req, res, JSON.stringify({ ...result, state: 0 }).slice(0, -2) + state + '}')
  })
  const submissions = { ...upload, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }
  app.post('/api/v1/submit', submissions, async (req) => {
    const user = req.user!
    ensure(!user.guest && Buffer.isBuffer(req.body))
    const description = z
      .string()
      .trim()
      .min(5)
      .max(1600)
      .parse(decodeURIComponent(String(req.headers['x-description'] || '')))
    await packages.submit(req.body, user.id, user.name, description)
    updates.changed((u) => u.review || u.id === user.id)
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
    if (status === 'report') {
      reports.check(user.id)
      reports.hit(user.id)
      await packages.report(hash, user.name, reason)
    } else {
      ensure(user.review)
      await packages.review(hash, user.id, status, reason)
    }
    const author = (await db.get<Release>('release', hash))?.author
    updates.changed((u) => u.review || u.id === author || status === 'approved' || status === 'blocked')
    return {}
  })
  if (existsSync('apps/desktop/dist/index.html')) await assets(app, resolve('apps/desktop/dist'))
  async function task(name: string, run: () => Promise<number>) {
    try {
      const removed = await run()
      if (removed) log('info', 'cleanup', { name, removed })
    } catch (e) {
      log('error', 'cleanup', { name, ...describe(e) })
    }
  }
  const tidy = () => task('records', async () => (await db.expire()) + (await accounts.clean())),
    collect = async () => {
      await task('orphans', db.orphans)
      await task('objects', () => db.collect())
    }
  const timers = [
    setTimeout(tidy, 60000),
    setInterval(tidy, 600000),
    setTimeout(collect, 1800000),
    setInterval(collect, 86400000),
  ]
  for (const timer of timers) timer.unref()
  /** Ends streams, finishes running requests (up to ten seconds) and closes the storage last. */
  async function close() {
    closing = true
    for (const timer of timers) clearTimeout(timer)
    const servers = [app.server, packages.server.server],
      end = Date.now() + 10000
    // Connections become idle one by one while the last requests finish.
    const drain = setInterval(() => {
      for (const server of servers)
        if (Date.now() < end) server.closeIdleConnections()
        else server.closeAllConnections()
    }, 50)
    await Promise.all([app.close(), packages.server.close(), net.close()])
    clearInterval(drain)
    accounts.close()
    for (const limit of [requests, writes, reports]) limit.stop()
    memory.stop()
    await db.close()
  }
  return { app, packages, net, db, data, updates, accounts, close, port, log }
}
