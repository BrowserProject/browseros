import { promisify } from 'node:util'
import { brotliCompress, brotliCompressSync, gzip, constants } from 'node:zlib'
import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Config, Release } from '../../packages/contracts/index.ts'
import { ensure, token, type DB, type Log } from './db.ts'
import type { Accounts } from './accounts.ts'
import { encoding } from './static.ts'
import type { Auth, Session } from './auth.ts'
import { describe } from './log.ts'
/** `json` gets the version the device has, if it named one that differs, and may answer with the difference. */
type Part = { tag: string; json: (since?: string) => { full?: string; changes?: string } }
/** `stale`: the last change could not be looked up. */
type Listener = {
  user: Auth
  last: string
  until: number
  stale?: boolean
  send: (revision: string) => void
  end: () => void
}
const br = promisify(brotliCompress),
  gz = promisify(gzip)
const part = (value: object, tagged: unknown = value): Part => {
  const full = JSON.stringify(value).slice(1, -1)
  return {
    json: () => ({ full }),
    tag: createHash('sha256')
      .update(tagged === value ? full : JSON.stringify(tagged))
      .digest('base64url')
      .slice(0, 10),
  }
}
/**
 * State of an account and its live updates. The state consists of parts, and the revision is the list of
 * their versions: whoever names the revision they have receives only the parts that differ, and of a long list
 * only the entries.
 */
export function live(
  db: DB,
  data: Accounts,
  charge: (id: string, bytes: number) => void,
  packages: { visible: (user: Auth) => Promise<Release[]> },
  base: { config: Config; quota: number; services: (id: string) => string[] },
  log: Log,
) {
  // Until the next start `rev` only grows. A restored backup may bring back an older one.
  const epoch = token().slice(0, 12)
  const small = new WeakMap<object, Part>()
  /** Settings and the list of apps keep their identity until they change. */
  function kept(name: string, value: object) {
    let known = small.get(value)
    if (!known) small.set(value, (known = part({ [name]: value })))
    return known
  }
  const catalogs = new WeakMap<Release[], Part>()
  /** Account and sessions as they are now, shared by all devices of the user. */
  async function look(id: string) {
    // Without the account itself: it is large and usually already here.
    const rows = await db.query(
      "SELECT kind,k,etag,CASE WHEN kind='session' THEN data ELSE '' END AS data FROM records WHERE (kind='account' AND k=?) OR (kind='session' AND k>=? AND k<?)",
      [id, id + '.', id + '.\u{10FFFF}'],
    )
    const etag = rows.find((r) => r.kind === 'account')?.etag
    ensure(etag, 'Konto fehlt', 401)
    const known = await data.at(id, etag)
    const sessions = rows
      .filter((r) => r.kind === 'session')
      .map((r) => JSON.parse(r.data) as Session)
      .filter((s) => s.expires > Date.now())
    return { known, sessions }
  }
  async function snapshot(user: Auth, found = look(user.id)) {
    const { known, sessions: all } = await found
    const sessions = all.map(({ id, label, expires }) => ({
      id,
      label,
      expires,
      current: id === user.session,
    }))
    const catalog = await packages.visible(user)
    let shown = catalogs.get(catalog)
    if (!shown) catalogs.set(catalog, (shown = part({ catalog })))
    const { account, core } = known,
      list = (name: 'items' | 'storage'): Part => ({
        tag: core.tags[name],
        json: (since) => data.render(known, name, since),
      })
    const parts: Part[] = [
      part({
        epoch,
        id: user.id,
        name: user.name,
        guest: user.guest,
        review: user.review,
        config: base.config,
        quota: base.quota,
        services: base.services(user.id),
      }),
      list('items'),
      kept('settings', account.settings),
      kept('installed', account.installed),
      list('storage'),
      shown,
      part(
        { sessions },
        sessions.map((s) => [s.id, s.label, s.current]),
      ),
    ]
    return {
      id: user.id,
      rev: account.rev,
      parts,
      revision: parts.map((p) => p.tag).join('.'),
      valid: sessions.some((s) => s.current),
    }
  }
  type Snapshot = Awaited<ReturnType<typeof snapshot>>
  /** `since` is the revision a device has. `delta`: it understands `changes`. */
  function render({ id, parts, revision, rev }: Snapshot, since = '', delta = false) {
    const known = since.split('.'),
      out = parts
        .map((p, i) => (p.tag === known[i] ? {} : p.json(delta ? known[i] : undefined)))
        .filter((p) => p.full || p.changes),
      changes = out.flatMap((p) => p.changes || [])
    const text =
      '{' +
      [
        '"revision":"' + revision + '","rev":' + rev,
        ...out.flatMap((p) => p.full || []),
        ...(changes.length ? ['"changes":{' + changes.join(',') + '}'] : []),
      ].join(',') +
      '}'
    charge(id, text.length)
    return text
  }
  /** Sends JSON, compressed when it is worth it. */
  async function reply(req: FastifyRequest, res: FastifyReply, body: string) {
    res.type('application/json; charset=utf-8')
    const name = body.length > 1200 && encoding(req, ['br', 'gzip'])
    if (!name) return res.send(body)
    res.headers({ 'Content-Encoding': name, Vary: 'Accept-Encoding' })
    if (name === 'gzip') return res.send(await gz(body, { level: 5 }))
    const { BROTLI_PARAM_QUALITY: quality, BROTLI_PARAM_SIZE_HINT: hint } = constants,
      params = { [quality]: 4, [hint]: body.length }
    // The usual few kilobytes take less time than the detour through the thread pool.
    return res.send(body.length < 32768 ? brotliCompressSync(body, { params }) : await br(body, { params }))
  }
  const listeners = new Map<string, Set<Listener>>()
  let closing = false
  function add(listener: Listener) {
    const id = listener.user.id,
      group = listeners.get(id) || new Set<Listener>()
    ensure(!closing, 'Server wird beendet', 503)
    ensure(group.size < 50, 'Zu viele offene Verbindungen', 429)
    listeners.set(id, group.add(listener))
    return () => {
      group.delete(listener)
      if (!group.size && listeners.get(id) === group) listeners.delete(id)
    }
  }
  /** Takes connections of one user. */
  async function update(group: Iterable<Listener>) {
    const all = [...group]
    if (!all.length) return
    const found = look(all[0].user.id)
    for (const l of all)
      try {
        const now = await snapshot(l.user, found)
        l.stale = false
        if (!now.valid) l.end()
        else if (now.revision !== l.last) l.send((l.last = now.revision))
      } catch (e) {
        if ((e as { statusCode?: number }).statusCode === 401) l.end()
        else {
          l.stale = true
          log('warn', 'notify', describe(e))
        }
      }
  }
  /** Tells the devices of one account, or of all accounts that match, what their revision is now. */
  function changed(who: string | ((user: Auth) => boolean)) {
    if (typeof who === 'string') return void update(listeners.get(who) || [])
    const groups = [...listeners.values()]
      .map((group) => [...group].filter((l) => who(l.user)))
      .filter((group) => group.length)
    // At most 200 accounts per second, otherwise all of them load at the same moment.
    const step = () => {
      for (const group of groups.splice(0, 20)) void update(group)
      if (groups.length) setTimeout(step, 100).unref()
    }
    step()
  }
  const beat = setInterval(() => {
    for (const group of listeners.values()) {
      for (const l of [...group])
        if (l.until < Date.now()) l.end()
        else if (!l.stale) l.send(l.last)
      // Silent until the database answers again, the device would take the old revision for the current one.
      const stale = [...group].filter((l) => l.stale)
      if (stale.length) void update(stale)
    }
  }, 15000)
  beat.unref()
  function routes(app: FastifyInstance, identify: (req: FastifyRequest) => Promise<Auth>) {
    app.get('/api/v1/state', async (req, res) => {
      const user = await identify(req)
      const { since, wait, delta } = req.query as { since?: string; wait?: string; delta?: string }
      if (since && wait) {
        // Long poll: answers as soon as something changes, also through proxies that hold back streams.
        await new Promise<void>((resolve, reject) => {
          const finish = () => {
            clearTimeout(timer)
            remove()
            resolve()
          }
          const timer = setTimeout(finish, Math.min(25, Math.max(1, Number(wait) || 1)) * 1000)
          let remove = () => {}
          try {
            remove = add({
              user,
              last: since,
              until: Infinity,
              send: (revision) => revision !== since && finish(),
              end: finish,
            })
          } catch (e) {
            clearTimeout(timer)
            return reject(e)
          }
          // It may have ended during the sign-in check.
          if (res.raw.destroyed) return finish()
          res.raw.once('close', finish)
          snapshot(user).then((current) => current.revision !== since && finish(), finish)
        })
        if (res.raw.destroyed) return res.hijack()
        ensure(await db.get('session', user.session), 'Sitzung abgelaufen', 401)
      }
      return reply(req, res, render(await snapshot(user), since, !!delta))
    })
    app.get('/api/v1/events', async (req, res) => {
      const user = await identify(req)
      // Closed during the check: nobody would ever remove the listener.
      if (res.raw.destroyed) return res.hijack()
      let remove = () => {}
      const listener: Listener = {
        user,
        last: '',
        // The client reconnects, which checks and extends its session.
        until: Date.now() + 3600000,
        send(revision) {
          // A device that no longer reads must not collect data here.
          if (res.raw.writableLength > 65536) res.raw.destroy()
          else res.raw.write('data: ' + revision + '\n\n')
        },
        end() {
          remove()
          res.raw.end()
        },
      }
      // Nothing is awaited up to the headers, so no update can get in between.
      remove = add(listener)
      res.raw.on('close', remove)
      res.hijack()
      for (const [name, value] of Object.entries(res.getHeaders())) if (value) res.raw.setHeader(name, value)
      res.raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      })
      // Spreads the reconnects after a restart.
      res.raw.write('retry: ' + Math.round(1000 + Math.random() * 4000) + '\n\n')
      await update([listener])
    })
  }
  return {
    snapshot,
    render,
    reply,
    changed,
    routes,
    count: () => [...listeners.values()].reduce((n, g) => n + g.size, 0),
    close() {
      closing = true
      clearInterval(beat)
      for (const group of listeners.values()) for (const l of [...group]) l.end()
    },
  }
}
