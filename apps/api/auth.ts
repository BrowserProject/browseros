import { scrypt, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import * as oidc from 'openid-client'
import { z } from 'zod'
import { token, hash, ensure, type DB, type Entry, type Env, type Log } from './db.ts'
import type { Accounts } from './accounts.ts'
import { demand, number } from './env.ts'
import { defaults, switched, type Account, type Config } from '../../packages/contracts/index.ts'
import { initialFiles, uuid } from '../../packages/files/index.ts'
import { limiter } from './limit.ts'
import { describe } from './log.ts'
type Identity = { id: string; name: string; guest: boolean; login: string; secret?: string; at?: number }
export type Auth = Omit<Identity, 'secret' | 'at'> & { session: string; review: boolean }
/** `subject` is what REVIEWERS contains: the login name in development, otherwise the OIDC subject. */
export type Session = {
  id: string
  user: string
  name: string
  guest: boolean
  label: string
  subject: string
  since: number
  expires: number
}
const hour = 3600000
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}
const loginSchema = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{3,36}$/),
  password: z.string().min(10).max(256),
})
export function auth(
  server: FastifyInstance,
  db: DB,
  data: Accounts,
  requests: ReturnType<typeof limiter>,
  env: Env,
  config: Config,
  origin: string,
  changed: (id: string) => void,
  log: Log,
) {
  const secure = origin.startsWith('https:')
  const cookie = secure ? '__Host-bos' : 'bos'
  const options = { httpOnly: true, secure, sameSite: 'lax' as const, path: '/' }
  const admins = (env.REVIEWERS || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)
  // Every use extends a session by `idle`, but never beyond `max` after the sign-in.
  const idle = number(env, 'SESSION_IDLE_HOURS', 72, 0.01) * hour,
    max = number(env, 'SESSION_MAX_HOURS', 168, 0.01) * hour
  demand(max >= idle, 'SESSION_MAX_HOURS ist kleiner als SESSION_IDLE_HOURS')
  const failures = limiter(20, 900)
  async function create(login: string, name: string, guest: boolean, secret?: string) {
    const user = { login, name, id: uuid(), guest, secret, at: Date.now() }
    const account: Account = {
      id: user.id,
      name,
      guest,
      rev: 1,
      items: initialFiles(),
      settings: defaults,
      installed: {},
      storage: {},
    }
    const entries = [['login', login, user], ...data.create(account)] satisfies Entry[]
    ensure(await db.insertAll(entries), 'Name bereits vergeben', 409)
    return user
  }
  async function issue(req: FastifyRequest, res: FastifyReply, user: Identity, subject: string) {
    const value = token(),
      id = user.id + '.' + hash(value)
    const [before, old] = req.cookies[cookie]?.split('.') || []
    if (before) await db.remove('session', before + '.' + hash(old || ''))
    await db.insert('session', id, {
      id,
      user: user.login,
      name: user.name,
      guest: user.guest,
      label: String(req.headers['user-agent'] || 'Browser').slice(0, 160),
      subject,
      since: Date.now(),
      expires: Date.now() + idle,
    } satisfies Session)
    // Every state names all sessions, so an account cannot collect any number of them.
    const all = (await db.list<Session>('session', user.id + '.')).sort((a, b) => b.expires - a.expires)
    for (const old of all.slice(50)) await db.remove('session', old.id)
    // The browser cache may hold files of the account before. Without a cookie `Vary` keeps them apart, and
    // clearing would only throw away the desktop that was just loaded.
    if (before && before !== user.id) res.header('Clear-Site-Data', '"cache"')
    // The cookie lasts as long as the session can last, the server decides earlier.
    res.setCookie(cookie, user.id + '.' + value, { ...options, maxAge: max / 1000 })
    changed(user.id)
    // Other tabs of this browser may still show the account before. They ask again at once, so the browser has to
    // have the new cookie by then.
    if (before && before !== user.id) setTimeout(changed, 1000, before).unref()
  }
  async function identify(req: FastifyRequest): Promise<Auth> {
    const [id, value] = req.cookies[cookie]?.split('.') || []
    ensure(id && value, 'Anmeldung erforderlich', 401)
    const session = id + '.' + hash(value)
    const s = await db.get<Session>('session', session)
    // Sessions of the previous version have no `subject` and end with the update.
    ensure(s?.subject !== undefined && s.expires > Date.now(), 'Sitzung abgelaufen', 401)
    // A tab that still shows another account must not act for this one.
    const shown = req.headers['x-account-id']
    ensure(req.method !== 'POST' || !shown || shown === id, switched, 409)
    // Only a verified session counts against the account, nobody can use up the limit of another one.
    requests.check(id)
    requests.hit(id)
    const expires = Math.min(Date.now() + idle, s.since + max)
    if (expires - s.expires > idle / 24)
      await db
        .change<Session, void>('session', session, (s) => {
          s.expires = expires
        })
        .catch((e) => ensure(e.statusCode !== 404, 'Sitzung abgelaufen', 401))
    // Deleting an account deletes its sessions, so there is no need to look at the account itself.
    return {
      id,
      login: s.user,
      name: s.name,
      guest: s.guest,
      session,
      review: admins.includes(s.subject),
    }
  }
  /** Guests cannot come back once their last session has ended. */
  async function clean() {
    let count = 0
    for (const user of await db.list<Identity>('login', 'guest:'))
      if ((user.at || 0) < Date.now() - hour && !(await db.rows('session', user.id + '.')).length) {
        await db.removeUser(user.login, user.id)
        count++
      }
    return count
  }
  server.post(
    '/api/v1/session',
    // Development only, the servers sign in through Keycloak. Wrong passwords are counted per name below.
    { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } },
    async (req, res) => {
      const type = z.object({ type: z.enum(['guest', 'register', 'login']) }).parse(req.body).type
      if (type === 'guest') {
        ensure(config.mode === 'dev')
        await issue(req, res, await create('guest:' + token(), 'Gast', true), '')
        return {}
      }
      ensure(!config.oidc)
      const { name, password } = loginSchema.parse(req.body),
        login = name.toLowerCase()
      if (type === 'register') {
        ensure(config.registration)
        const salt = token()
        await issue(
          req,
          res,
          await create(login, name, false, salt + ':' + (await derive(password, salt)).toString('hex')),
          login,
        )
        return {}
      }
      failures.check(login)
      const user = await db.get<Identity>('login', login)
      const [salt, stored] = user?.secret?.split(':') || [token(), '']
      const computed = await derive(password, salt)
      const ok = user && stored && timingSafeEqual(computed, Buffer.from(stored, 'hex'))
      if (!ok) failures.hit(login)
      ensure(ok, 'Anmeldedaten falsch', 401)
      await issue(req, res, user, login)
      return {}
    },
  )
  function leave(res: FastifyReply) {
    res.clearCookie(cookie, options)
    // Files of the account may be in the browser cache.
    res.header('Clear-Site-Data', '"cache"')
  }
  server.post('/api/v1/logout', async (req, res) => {
    const u = await identify(req)
    await db.remove('session', u.session)
    changed(u.id)
    leave(res)
    return {}
  })
  server.post('/api/v1/revoke', async (req) => {
    const u = await identify(req),
      id = z.object({ id: z.string() }).parse(req.body).id
    ensure(id.startsWith(u.id + '.'))
    await db.remove('session', id)
    changed(u.id)
    return {}
  })
  server.post('/api/v1/delete', async (req, res) => {
    const u = await identify(req)
    await db.removeUser(u.login, u.id)
    changed(u.id)
    leave(res)
    return {}
  })
  if (config.oidc) {
    let known: { client: Promise<oidc.Configuration>; until: number } | undefined
    /** Configuration of the identity provider, read again once an hour and after a failure. */
    async function provider() {
      if (!known || known.until < Date.now())
        known = {
          client: oidc.discovery(new URL(env.OIDC_ISSUER!), env.OIDC_CLIENT!, env.OIDC_SECRET, undefined, {
            timeout: 10,
          }),
          until: Date.now() + hour,
        }
      try {
        return await known.client
      } catch (cause) {
        known = undefined
        throw Object.assign(new Error('Anmeldedienst nicht erreichbar', { cause }), { statusCode: 503 })
      }
    }
    const redirect_uri = origin + '/api/v1/callback'
    const attempts = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }
    server.get('/api/v1/login', attempts, async (req, res) => {
      const client = await provider()
      const state = oidc.randomState(),
        nonce = oidc.randomNonce(),
        verifier = oidc.randomPKCECodeVerifier(),
        id = token()
      await db.insert('challenge', hash(id), { state, nonce, verifier, expires: Date.now() + 300000 })
      res.setCookie(cookie + '-state', id, { ...options, maxAge: 300 })
      const url = oidc.buildAuthorizationUrl(client, {
        redirect_uri,
        scope: 'openid profile email',
        state,
        nonce,
        code_challenge_method: 'S256',
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        prompt: 'login',
      })
      return res.redirect(url.href)
    })
    server.get('/api/v1/callback', attempts, async (req, res) => {
      const key = hash(req.cookies[cookie + '-state'] || '')
      const c = await db.get<{ state: string; nonce: string; verifier: string; expires: number }>(
        'challenge',
        key,
      )
      res.clearCookie(cookie + '-state', options)
      // Cancelled, expired or opened twice: back to the start page, from there a new attempt is one click.
      if (!c || c.expires < Date.now() || (req.query as { error?: string }).error) return res.redirect('/')
      await db.remove('challenge', key)
      const client = await provider()
      const grant = await oidc
        .authorizationCodeGrant(client, new URL(req.url, origin), {
          pkceCodeVerifier: c.verifier,
          expectedState: c.state,
          expectedNonce: c.nonce,
          idTokenExpected: true,
        })
        .catch((e) => void log('warn', 'login', describe(e)))
      if (!grant) return res.redirect('/')
      const claims = grant.claims()
      ensure(claims)
      const login = 'oidc:' + hash(claims.iss + '|' + claims.sub)
      const name = String(claims.preferred_username || claims.name || 'Benutzer').slice(0, 64)
      const find = () => db.get<Identity>('login', login)
      const user =
        (await find()) ||
        (await create(login, name, false).catch(async (e) => {
          // Two first sign-ins at the same time: the other one has created the account.
          const other = await find()
          if (!other) throw e
          return other
        }))
      await issue(req, res, user, claims.sub)
      return res.redirect('/')
    })
  }
  return {
    identify,
    clean,
    close: () => failures.stop(),
  }
}
