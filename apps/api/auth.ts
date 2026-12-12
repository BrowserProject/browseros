import { scrypt, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import * as oidc from 'openid-client'
import { z } from 'zod'
import { token, hash, ensure, type DB, type Env } from './db.ts'
import { defaults, type Config } from '../../packages/contracts/index.ts'
import { initialFiles, uuid } from '../../packages/files/index.ts'
import type { RecordData } from './actions.ts'
type Identity = { id: string; name: string; guest: boolean; login: string; secret?: string }
type Auth = Identity & { session: string; review: boolean }
type Session = { id: string; user: string; label: string; expires: number; review: boolean }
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
export function auth(server: FastifyInstance, db: DB, env: Env, config: Config, origin: string) {
  const secure = origin.startsWith('https:')
  const cookie = secure ? '__Host-bos' : 'bos'
  const options = { httpOnly: true, secure, sameSite: 'lax' as const, path: '/' }
  const admins = env.REVIEWERS?.split(',') || []
  const duration = 12 * 3600
  async function create(login: string, name: string, guest: boolean, secret?: string) {
    const user = { login, name, id: uuid(), guest, secret }
    ensure(await db.insert('login', login, user), 'Name bereits vergeben', 409)
    const account: RecordData = {
      id: user.id,
      name,
      guest,
      rev: 1,
      items: initialFiles(),
      settings: defaults,
      installed: {},
      storage: {},
      ops: {},
    }
    await db.insert('account', user.id, account)
    return user
  }
  async function issue(req: FastifyRequest, res: FastifyReply, user: Identity, review = false) {
    const value = token(),
      id = user.id + '.' + hash(value)
    const previous = req.cookies[cookie]
    if (previous)
      await db.remove('session', previous.split('.')[0] + '.' + hash(previous.split('.')[1] || ''))
    await db.insert('session', id, {
      id,
      user: user.login,
      label: String(req.headers['user-agent'] || 'Browser').slice(0, 160),
      expires: Date.now() + duration * 1000,
      review,
    })
    res.setCookie(cookie, user.id + '.' + value, { ...options, maxAge: duration })
  }
  async function identify(req: FastifyRequest): Promise<Auth> {
    const [id, value] = req.cookies[cookie]?.split('.') || []
    ensure(id && value, 'Anmeldung erforderlich', 401)
    const session = id + '.' + hash(value)
    const s = await db.get<Session>('session', session)
    ensure(s && s.expires > Date.now(), 'Sitzung abgelaufen', 401)
    const user = await db.get<Identity>('login', s.user)
    ensure(user?.id === id, 'Konto fehlt', 401)
    return { ...user, session, review: s.review }
  }
  async function devices(u: Auth) {
    const rows = await db.list<Session>('session', u.id + '.')
    return rows
      .filter((s) => s.expires > Date.now())
      .map(({ id, label, expires }) => ({ id, label, expires, current: id === u.session }))
  }
  server.post(
    '/api/v1/session',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, res) => {
      const type = z.object({ type: z.enum(['guest', 'register', 'login']) }).parse(req.body).type
      if (type === 'guest') {
        ensure(config.mode === 'dev')
        await issue(req, res, await create('guest:' + token(), 'Gast', true))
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
        )
        return {}
      }
      const user = await db.get<Identity>('login', login)
      const [salt, stored] = user?.secret?.split(':') || [token(), '']
      const computed = await derive(password, salt)
      ensure(
        user && stored && timingSafeEqual(computed, Buffer.from(stored, 'hex')),
        'Anmeldedaten falsch',
        401,
      )
      await issue(req, res, user, admins.includes(login))
      return {}
    },
  )
  server.post('/api/v1/logout', async (req, res) => {
    const u = await identify(req)
    await db.remove('session', u.session)
    res.clearCookie(cookie, options)
    return {}
  })
  server.post('/api/v1/revoke', async (req) => {
    const u = await identify(req),
      id = z.object({ id: z.string() }).parse(req.body).id
    ensure(id.startsWith(u.id + '.'))
    await db.remove('session', id)
    return {}
  })
  server.post('/api/v1/delete', async (req) => {
    const u = await identify(req)
    for (const s of await devices(u)) await db.remove('session', s.id)
    await db.remove('account', u.id)
    await db.remove('login', u.login)
    return {}
  })
  if (config.oidc) {
    const provider = () => oidc.discovery(new URL(env.OIDC_ISSUER!), env.OIDC_CLIENT!, env.OIDC_SECRET)
    const redirect_uri = origin + '/api/v1/callback'
    server.get('/api/v1/login', async (req, res) => {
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
    server.get('/api/v1/callback', async (req, res) => {
      const key = hash(req.cookies[cookie + '-state'] || '')
      const c = await db.get<{ state: string; nonce: string; verifier: string; expires: number }>(
        'challenge',
        key,
      )
      ensure(c && c.expires > Date.now())
      await db.remove('challenge', key)
      const grant = await oidc.authorizationCodeGrant(await provider(), new URL(req.url, origin), {
        pkceCodeVerifier: c.verifier,
        expectedState: c.state,
        expectedNonce: c.nonce,
        idTokenExpected: true,
      })
      const claims = grant.claims()
      ensure(claims)
      const login = 'oidc:' + hash(claims.iss + '|' + claims.sub)
      const user =
        (await db.get<Identity>('login', login)) ||
        (await create(
          login,
          String(claims.preferred_username || claims.name || 'Benutzer').slice(0, 64),
          false,
        ))
      await issue(req, res, user, admins.includes(claims.sub))
      return res.redirect('/')
    })
  }
  return { identify, devices }
}
