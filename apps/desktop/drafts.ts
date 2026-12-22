import { createStore, promisifyRequest, type UseStore } from 'idb-keyval'
/**
 * Unsaved text of open windows, kept in this browser until it is saved or discarded. A database of its own:
 * the queue of waiting files reads its whole store. `rest` belongs to the app of the window.
 */
export type Draft = {
  key: string
  user: string
  guest: boolean
  at: number
  app: string
  file?: string
  text: string
  rest?: unknown
}
export type Content = Pick<Draft, 'app' | 'file' | 'text' | 'rest'>
const days = 30,
  // Characters per account, the oldest drafts go first
  most = 64_000_000,
  // From here on writing takes longer than a frame on a slow device
  big = 200_000
const database = createStore('browseros-drafts', 'drafts')
// A browser without IndexedDB fails like one that refuses it, and not at once
const store: UseStore = async (mode, work) => database(mode, work)
const mine = (user: string) => IDBKeyRange.bound(user + ':', user + ':\uffff')
const write = (work: (s: IDBObjectStore) => void) =>
  store('readwrite', (s) => {
    work(s)
    // Without waiting for the answer: the page may be gone by then.
    s.transaction.commit?.()
    return promisifyRequest(s.transaction)
  })
const lockName = (key: string) => 'browseros-draft:' + key
type Job = { read: () => Content | undefined; since: number; timer: number }
/** Drafts that some account left behind: too old, or of a guest who is not signed in any more. */
export const tidy = (user?: string) =>
  store('readwrite', (s) => {
    const request = s.openCursor()
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      const { user: owner, guest, at } = cursor.value as Draft
      if ((guest && owner !== user) || at < Date.now() - days * 86400000) cursor.delete()
      cursor.continue()
    }
    return promisifyRequest(s.transaction)
  }).catch(() => {})
export function createDrafts(user: string, guest: boolean) {
  const jobs = new Map<string, Job>(),
    // Whoever holds the lock of a draft shows it. A crash or a discarded tab gives it back.
    held = new Map<string, (() => void) | undefined>(),
    sizes = new Map<string, number>()
  let ended = false
  const hold = (key: string) =>
    new Promise<boolean>((answer) => {
      if (held.has(key)) return answer(true)
      held.set(key, undefined)
      if (!navigator.locks) return answer(true)
      navigator.locks
        .request(lockName(key), { ifAvailable: true }, (lock) => {
          answer(!!lock)
          if (!lock) held.delete(key)
          return lock && held.has(key) ? new Promise<void>((free) => held.set(key, free)) : undefined
        })
        // Refused, for example in a frame of another website: like a browser without locks
        .catch(() => answer(true))
    })
  function free(key: string) {
    held.get(key)?.()
    held.delete(key)
  }
  async function save(key: string) {
    const job = jobs.get(key)
    if (!job) return
    clearTimeout(job.timer)
    jobs.delete(key)
    const content = job.read()
    if (!content) return
    sizes.set(key, content.text.length)
    try {
      await write((s) =>
        s.put({ ...content, key, user, guest, at: Date.now() } satisfies Draft, user + ':' + key),
      )
    } catch (e) {
      // Safari loses the connection in the background: once more later on, unless there is a newer one.
      if ((e as Error)?.name !== 'QuotaExceededError' && held.has(key) && !ended && !jobs.has(key))
        jobs.set(key, { ...job, timer: window.setTimeout(save, 5000, key) })
    }
  }
  const flush = () => {
    for (const key of [...jobs.keys()]) void save(key)
  }
  const hidden = () => {
    if (document.hidden) flush()
  }
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', hidden)
  return {
    /** What windows left behind that no tab shows any more, oldest first. */
    async claim(): Promise<Draft[]> {
      const work = (async () => {
        const all = await store('readonly', (s) => promisifyRequest<Draft[]>(s.getAll(mine(user))))
        let room = most
        const found: Draft[] = []
        for (const d of all.sort((a, b) => b.at - a.at)) {
          if ((room -= d.text.length) < 0) void write((s) => s.delete(user + ':' + d.key))
          else if (await hold(d.key)) found.unshift(d)
        }
        return found
      })()
      // The start does not wait for a database that hangs. The next one finds what is in there.
      let late = false
      const limit = new Promise<Draft[]>((done) =>
        setTimeout(() => {
          late = true
          done([])
        }, 1500),
      )
      void work.then((list) => late && list.forEach((d) => free(d.key))).catch(() => {})
      return Promise.race([work.catch(() => []), limit])
    },
    /** Gives a draft back to whoever starts next. */
    free,
    async read(key: string): Promise<Draft | undefined> {
      await save(key)
      return store('readonly', (s) => promisifyRequest<Draft | undefined>(s.get(user + ':' + key)))
    },
    /** To be called on every change. `read` runs in the next pause, at the latest after a second. */
    keep(key: string, read: Job['read']) {
      if (ended) return
      void hold(key)
      const now = Date.now(),
        long = (sizes.get(key) || 0) > big,
        { since = now, timer = 0 } = jobs.get(key) || {}
      clearTimeout(timer)
      const wait = Math.max(0, Math.min(long ? 1000 : 300, since + (long ? 10000 : 1000) - now))
      jobs.set(key, { read, since, timer: window.setTimeout(save, wait, key) })
      if (document.hidden) void save(key)
    },
    drop(key: string) {
      if (!held.has(key)) return
      clearTimeout(jobs.get(key)?.timer)
      jobs.delete(key)
      sizes.delete(key)
      free(key)
      void write((s) => s.delete(user + ':' + key)).catch(() => {})
    },
    /** `forget` after signing out. A session that ran out keeps the drafts for the next one. */
    async end(forget: boolean) {
      if (forget) for (const { timer } of jobs.values()) clearTimeout(timer)
      else flush()
      ended = true
      jobs.clear()
      for (const key of [...held.keys()]) free(key)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', hidden)
      // Also what other tabs keep
      if (forget) await write((s) => s.delete(mine(user))).catch(() => {})
    },
  }
}
