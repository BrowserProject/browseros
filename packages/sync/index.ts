import { delMany, get, getMany, keys, setMany, update } from 'idb-keyval'
import { switched, type Action, type Changes, type State, type Result } from '../contracts/index.ts'
export const root = '/api/v1/'
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    /** Seconds until the server wants to be asked again, if it said so. */
    public wait?: number,
  ) {
    super(message)
  }
}
async function check(response: Response) {
  if (response.ok) return response
  // A proxy in front answers with a page of its own when the server is away.
  const { error } = await response.json().catch(() => ({ error: 'Server nicht erreichbar' }))
  throw new ApiError(error, response.status, Number(response.headers.get('Retry-After')) || undefined)
}
// Account of the running subscription. Its desktop may still be there when another tab has changed the cookie.
let owner: string | undefined
// Told when the server has refused a request because of that
const moved = new Set<() => void>()
const isSwitch = (e: unknown) => e instanceof ApiError && e.status === 409 && e.message === switched
export async function api<T = unknown>(
  path: string,
  data?: unknown,
  extra: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<T> {
  const binary = data instanceof Blob,
    account = owner ?? current?.id
  const response = await fetch(
    root + path,
    data === undefined
      ? { signal }
      : {
          method: 'POST',
          headers: {
            'Content-Type': binary ? 'application/octet-stream' : 'application/json',
            'X-BrowserOS': '1',
            ...(account ? { 'X-Account-ID': account } : {}),
            ...extra,
          },
          body: binary ? data : JSON.stringify(data),
          signal,
        },
  )
  try {
    return await (await check(response)).json()
  } catch (e) {
    if (isSwitch(e)) for (const tell of moved) tell()
    throw e
  }
}
// The state as of the last answer. The server only sends what changed since `revision`.
let current: State | undefined,
  // Number of requests so far, and of the one that led to `current`
  asked = 0,
  from = 0,
  // Set by an answer to an action: the next readState() needs no request of its own.
  delivered = 0,
  running: Promise<State> | undefined,
  queued: Promise<State> | undefined
type Delta = State & { changes?: Changes }
/** Applies the entries that changed to the lists of `base`. Untouched entries keep their identity. */
function patch(base: State, { items, storage }: Changes): Partial<State> {
  const out: Partial<State> = {}
  if (items) {
    const list = new Map(base.items.map((i) => [i.id, i]))
    for (const id of items.drop) list.delete(id)
    for (const i of items.set) list.set(i.id, i)
    out.items = [...list.values()]
  }
  if (storage) {
    out.storage = { ...base.storage, ...storage.set }
    for (const app of storage.drop) delete out.storage[app]
  }
  return out
}
/**
 * Applies the answer to request number `n` to the state it was requested for. An older one never replaces a
 * newer one: within a run of the server `rev` tells, otherwise (it may have started from a backup, or somebody
 * else has signed in) the order.
 */
function merge(base: State | undefined, { changes, ...delta }: Delta, n: number): State {
  if (current && base && delta.revision === current.revision) return current
  const next = { ...base, ...delta, ...(base && changes && patch(base, changes)) }
  const newer =
    !current || (current.id === next.id && current.epoch === next.epoch ? next.rev >= current.rev : n > from)
  if (newer) {
    current = next
    from = n
  }
  return current!
}
async function pull(wait = 0, signal?: AbortSignal) {
  const base = current,
    n = ++asked
  return merge(
    base,
    await api<Delta>(
      'state' + (base?.revision ? '?delta=1&since=' + base.revision + (wait ? '&wait=' + wait : '') : ''),
      undefined,
      {},
      signal,
    ),
    n,
  )
}
/** Current state; the same object as before, and unchanged parts of it, keep their identity. */
export function readState(): Promise<State> {
  if (current && Date.now() - delivered < 1000) {
    delivered = 0
    return Promise.resolve(current)
  }
  // Calls during a request share the one after it: the running one may have started too early.
  if (running) return (queued ??= running.catch(() => {}).then(start))
  return start()
}
function start(): Promise<State> {
  queued = undefined
  const mine = pull(0, AbortSignal.timeout(30000)).finally(() => {
    if (running === mine) running = undefined
  })
  return (running = mine)
}
export async function readFile(id: string, rev?: number) {
  const response = await fetch(root + 'file/' + id + (rev ? '?rev=' + rev : ''))
  if (!response.ok) throw Error('Datei konnte nicht geladen werden')
  return response.blob()
}
/** A file that waits, without its content of `size` bytes. `error`: the server refused it for good. */
export type Job = { cmd: Action; op: string; when: number; size: number; error?: string }
async function send(user: string, { cmd, op }: Pick<Job, 'cmd' | 'op'>, body?: Blob, signal?: AbortSignal) {
  const base = current?.id === user ? current : undefined,
    n = ++asked
  const headers = {
    'X-Request-ID': op,
    'X-Account-ID': user,
    ...(base?.revision ? { 'X-Since': base.revision, 'X-Delta': '1' } : {}),
    ...(body ? { 'X-Command': encodeURIComponent(JSON.stringify(cmd)) } : {}),
  }
  const { state, ...result } = await api<Result & { state?: Delta }>('action', body || cmd, headers, signal)
  if (state) {
    merge(base, state, n)
    delivered = Date.now()
  }
  return result as Result
}
/** The same request may succeed later: no connection, server or limit busy, signed out, somebody else signed in. */
const temporary = (e: unknown) =>
  !(e instanceof ApiError) || e.status >= 500 || [401, 408, 429].includes(e.status) || isSwitch(e)
/** Nothing else can succeed right now either. */
const general = (e: unknown) => !(e instanceof ApiError) || [401, 429].includes(e.status) || isSwitch(e)
// The contents are entries of their own, so that looking at the list does not load them all into memory.
const queue = (user: string) => 'browseros-queue:' + user + ':',
  content = (key: string) => 'browseros-content:' + key,
  // Earlier versions kept both in one entry. A tab of theirs may still be open.
  older = (user: string) => 'browseros:' + user + ':'
type Older = Omit<Job, 'size'> & { body?: Blob | ArrayBuffer }
const named = async (prefix: string) =>
  (await keys()).filter((k): k is string => typeof k === 'string' && k.startsWith(prefix))
// Safari refuses blobs in IndexedDB in some modes, so the queue holds plain bytes. Both entries or none.
const store = async (key: string, job: Job, body: Blob | ArrayBuffer) =>
  setMany([
    [key, job],
    [content(key), body instanceof Blob ? await body.arrayBuffer() : body],
  ])
/** The key of an entry of this account, also under the name an earlier version gave it. */
const nameOf = (user: string, key: string) =>
  key.startsWith(older(user))
    ? queue(user) + key.slice(older(user).length)
    : key.startsWith(queue(user))
      ? key
      : undefined
/** What waits in this browser for the account, oldest first. */
export async function pending(user: string): Promise<[string, Job][]> {
  for (const old of await named(older(user))) {
    const found = await get<Older>(old)
    if (found) {
      const { body = new ArrayBuffer(0), ...job } = found
      await store(
        queue(user) + job.op,
        { ...job, size: body instanceof Blob ? body.size : body.byteLength },
        body,
      )
    }
    await delMany([old])
  }
  const mine = await named(queue(user)),
    jobs = await getMany<Job | undefined>(mine)
  return mine
    .flatMap((key, i): [string, Job][] => (jobs[i] ? [[key, jobs[i]]] : []))
    .sort((a, b) => a[1].when - b[1].when)
}
/** Content of a waiting file; undefined if it has been sent meanwhile. */
export async function waitingBody(user: string, key: string): Promise<Blob | undefined> {
  const known = nameOf(user, key),
    bytes = known ? await get<ArrayBuffer>(content(known)) : undefined
  return bytes && new Blob([bytes])
}
/** Gives up a waiting file. */
export async function discard(user: string, key: string) {
  const known = nameOf(user, key)
  if (known) await delMany([known, content(known), key])
}
// How often a file has failed in this tab
const failed = new Map<string, number>()
/**
 * Sends everything that is waiting. A refused file stays in the queue and is tried again with `again`, because
 * there may be room for it by now. One that fails for now does not hold up the others either: they go first
 * the next time. `later` is the reason to come back. `signal` gives up a request that gets no answer.
 */
export async function retry(user: string, again = true, signal?: AbortSignal) {
  let sent = 0,
    conflicts = 0,
    busy = 0,
    refused: ApiError | undefined,
    later: unknown
  const jobs = (await pending(user))
    .filter(([, job]) => again || !job.error)
    .sort(([a], [b]) => (failed.get(a) || 0) - (failed.get(b) || 0))
  for (const [key, job] of jobs) {
    try {
      const body = await waitingBody(user, key)
      // Another tab was faster.
      if (!body) continue
      const r = await send(user, job, body, signal)
      await discard(user, key)
      failed.delete(key)
      sent++
      if (r.conflict) conflicts++
      busy = 0
    } catch (e) {
      if (temporary(e)) {
        later ??= e
        failed.set(key, (failed.get(key) || 0) + 1)
        // A server that is down for all of them does not get every file.
        if (general(e) || ++busy > 2) break
        continue
      }
      refused ??= e as ApiError
      const error = (e as Error).message
      if (error !== job.error)
        await update<Job | undefined>(key, (old) => old && { ...old, error }).catch(() => {})
    }
  }
  return { sent, conflicts, refused, later }
}
/** Waiting files that the server refused for good. `name` is empty for a new version of a known file. */
export async function refused(user: string) {
  return (await pending(user)).flatMap(([key, { cmd, size, error }]) =>
    error ? [{ key, cmd, size, error, name: String(cmd.name || '') }] : [],
  )
}
/** The file waits in this browser, `key` names it. */
export class Queued extends Error {
  constructor(public key: string) {
    super('Lokal vorgemerkt. Die Datei wird bei Verbindung erneut gesendet.')
  }
}
// Told when a file was put into the queue, with the time the server named
const waiting = new Set<(wait?: number) => unknown>()
/**
 * Sends a change. A file that cannot be sent for now is queued, which throws `Queued`. `replaces` is the key of an
 * older version in the queue that this one takes the place of; versions of other tabs stay, the server makes a
 * conflict copy of them. `wait`: the caller repeats what meets the limit, it is not queued. After `signal` it is
 * given up and not queued either.
 */
export async function change(
  user: string,
  cmd: Action,
  body?: Blob,
  { replaces, wait, signal }: { replaces?: string; wait?: boolean; signal?: AbortSignal } = {},
) {
  const job = { cmd, op: crypto.randomUUID(), when: Date.now(), size: body?.size || 0 },
    key = queue(user) + job.op
  let stored = false
  async function keep() {
    await store(key, job, body!)
    stored = true
    if (replaces) await discard(user, replaces)
  }
  // Takes the place of the older one first, otherwise that one might be sent at the same time.
  if (replaces && body) await keep().catch(() => {})
  try {
    const result = await send(user, job, body, signal)
    if (stored) await discard(user, key).catch(() => {})
    return result
  } catch (e) {
    const limited = e instanceof ApiError && e.status === 429
    if (!temporary(e) || !body || signal?.aborted || (wait && limited && !stored)) {
      if (stored) await discard(user, key).catch(() => {})
      throw e
    }
    if (!stored) await keep()
    for (const tell of waiting) tell(e instanceof ApiError ? e.wait : undefined)
    throw new Queued(key)
  }
}
export type Status = { online: boolean; conflicts?: number; error?: string }
/** Milliseconds to the time the server named. Not everyone at the same moment. */
const pause = (wait = 5) => (wait + Math.random() * 3) * 1000
/** Version of the first part of the state: run of the server, account and configuration. */
const head = (revision = '') => revision.split('.')[0]
const first = 5000, // until a stream has to deliver its first event
  silent = 40000, // the server sends something every 15 seconds
  rest = 15000 // between long requests of a hidden tab
/**
 * Keeps a signed-in desktop up to date and returns the function that ends it. `onChange` loads the state with
 * readState() and is only called when there is a new one. `onStatus` reports the connection.
 *
 * Changes arrive as an event stream. If a proxy holds the stream back, long requests take its place: they are
 * answered at the moment of a change. A silent stream, waking up and a new network lead to a reconnect.
 *
 * A hidden tab only notes that there is something new and loads it when somebody looks at it. The end of the
 * session, another account and a restart of the server (maybe with a new version) count at once.
 */
export function subscribe(
  user: string,
  onChange: () => unknown,
  onStatus: (status: Status) => void = () => {},
): () => void {
  let stopped = false,
    source: EventSource | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    poll: AbortController | undefined,
    polledSince = 0,
    failures = 0,
    heard = Date.now(),
    online: boolean | undefined,
    resend: ReturnType<typeof setTimeout> | undefined,
    refusals = 0,
    loading = false,
    again = false,
    missed = false,
    reload: ReturnType<typeof setTimeout> | undefined,
    flushing: Promise<unknown> = Promise.resolve(),
    sending: AbortController | undefined
  const hidden = () => document.visibilityState === 'hidden'
  function later(ms: number, fn: () => void) {
    clearTimeout(timer)
    timer = setTimeout(fn, ms)
  }
  function lost(e?: unknown) {
    online = false
    if (!stopped)
      onStatus({ online, error: e instanceof ApiError && e.status !== 401 ? e.message : undefined })
  }
  async function load() {
    if (loading) {
      again = true
      return
    }
    loading = true
    clearTimeout(reload)
    try {
      do {
        again = missed = false
        await onChange()
      } while (again && !stopped)
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 429)) throw e
      // Not offline, only too many requests
      if (!stopped) reload = setTimeout(() => load().catch(lost), pause(e.wait))
    } finally {
      loading = false
    }
  }
  /** The server has answered: report it and send waiting files. */
  function connected() {
    heard = Date.now()
    failures = 0
    if (online || stopped) return
    online = true
    refusals = 0
    onStatus({ online })
    void flush(true)
  }
  /** Sends waiting files. What fails for now is tried again later, also while the connection stays. */
  async function flush(again: boolean) {
    clearTimeout(resend)
    resend = undefined
    const run = flushing.then(() => {
      if (stopped) return
      sending = new AbortController()
      return retry(user, again, sending.signal)
    })
    flushing = run.catch(() => {})
    // Without IndexedDB (some private windows) nothing can be waiting.
    const done = await run.catch(() => undefined)
    if (!done) return
    const { sent, conflicts, refused, later } = done
    if (sent) await load().catch(lost)
    if (sent) refusals = 0
    if (later instanceof ApiError) {
      if (later.status !== 401 && !isSwitch(later)) soon(later.wait)
    } else if (later) {
      lost(later)
      soon()
    }
    if (!stopped && online && (conflicts || refused)) onStatus({ online, conflicts, error: refused?.message })
  }
  function soon(wait?: number) {
    clearTimeout(resend)
    if (stopped) return
    const own = Math.min(60000, 2000 * 2 ** refusals++) * (0.5 + Math.random())
    resend = setTimeout(() => void flush(false), wait ? pause(wait) : own)
  }
  function close() {
    clearTimeout(timer)
    source?.close()
    source = undefined
    poll?.abort()
    poll = undefined
  }
  function reconnect() {
    close()
    if (stopped) return
    // Spread out, because a restart of the server affects everyone at the same time.
    const wait = Math.min(30000, 1000 * 2 ** failures++) * (0.5 + Math.random())
    later(wait, stream)
  }
  function stream() {
    close()
    if (stopped) return
    // Known to be held back a moment ago
    if (Date.now() - polledSince < 600000) return void longPoll()
    const mine = (source = new EventSource(root + 'events'))
    let events = 0
    // Nothing at all: something in between collects the stream. Silence later on: the connection is dead.
    const expect = () => later(events ? silent : first, () => (events ? stream() : void longPoll()))
    expect()
    mine.onmessage = (e) => {
      if (source !== mine) return
      events++
      expect()
      void (async () => {
        if (e.data === current?.revision) missed = false
        else if (hidden() && head(e.data) === head(current?.revision)) missed = true
        else {
          delivered = 0
          await load()
        }
        connected()
      })().catch(lost)
    }
    mine.onerror = () => {
      if (source !== mine) return
      // An ended session also shows up here; loading the state tells the difference.
      if (!events && failures > 2) void longPoll()
      else reconnect()
      load().catch(lost)
    }
  }
  async function longPoll() {
    close()
    const mine = (poll = new AbortController())
    polledSince ||= Date.now()
    while (!stopped && poll === mine)
      try {
        const before = current,
          start = Date.now(),
          limit = setTimeout(() => mine.abort(), silent)
        await pull(before && online ? 25 : 0, mine.signal).finally(() => clearTimeout(limit))
        if (poll !== mine) return
        if (current !== before) {
          delivered = Date.now()
          await load()
        } else if (before && online && Date.now() - start < 1000)
          // Answered at once, but with nothing new: never ask in a tight loop.
          await new Promise((resolve) => setTimeout(resolve, 1000))
        connected()
        if (hidden()) await rested(mine.signal)
        if (poll !== mine) return
        // The proxy may be gone by now.
        if (Date.now() - polledSince > 600000) {
          polledSince = 0
          return stream()
        }
      } catch (e) {
        if (stopped || poll !== mine) return
        if (e instanceof ApiError && e.status === 429) return later(pause(e.wait), () => void longPoll())
        lost(e)
        const wait = Math.min(30000, 1000 * 2 ** failures++) * (0.5 + Math.random())
        if (!(e instanceof ApiError && e.status === 401)) return later(wait, () => void longPoll())
        // Loading tells whether the session is over, which ends this subscription. It may also be a new one of
        // the same account, or the connection fails right now.
        close()
        await load().catch(lost)
        return later(wait, () => void longPoll())
      }
  }
  /** Until the tab is visible, or for a while. */
  const rested = (end: AbortSignal) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(done, rest)
      function done() {
        clearTimeout(timer)
        document.removeEventListener('visibilitychange', done)
        resolve()
      }
      document.addEventListener('visibilitychange', done)
      end.addEventListener('abort', done)
    })
  function wake() {
    if (hidden()) return
    if (Date.now() - heard > 20000) restart()
    else if (missed) load().catch(lost)
  }
  function restart() {
    failures = 0
    stream()
    load().catch(lost)
  }
  /** Another network may have no proxy. */
  function renew() {
    polledSince = 0
    // What was on its way through the old network may never get an answer.
    sending?.abort()
    restart()
    void flush(true)
  }
  function changed() {
    delivered = 0
    load().catch(lost)
  }
  function offline() {
    sending?.abort()
    lost()
  }
  window.addEventListener('online', renew)
  window.addEventListener('offline', offline)
  window.addEventListener('pageshow', wake)
  document.addEventListener('visibilitychange', wake)
  // Many files in a row must not push the next attempt further and further away.
  const queued = (wait?: number) => resend || soon(wait)
  waiting.add(queued)
  moved.add(changed)
  owner = user
  stream()
  return () => {
    stopped = true
    clearTimeout(resend)
    clearTimeout(reload)
    waiting.delete(queued)
    moved.delete(changed)
    if (owner === user) owner = undefined
    close()
    window.removeEventListener('online', renew)
    window.removeEventListener('offline', offline)
    window.removeEventListener('pageshow', wake)
    document.removeEventListener('visibilitychange', wake)
  }
}
