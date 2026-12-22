import type { IncomingMessage, ServerResponse } from 'node:http'
import { ensure } from './db.ts'
/** Counts per key within a fixed time window; memory is released when the window ends. */
export function limiter(max: number, seconds: number) {
  const counts = new Map<string, number>()
  let end = Date.now() + seconds * 1000
  const timer = setInterval(() => {
    counts.clear()
    end = Date.now() + seconds * 1000
  }, seconds * 1000)
  timer.unref()
  return {
    check(key: string) {
      const rest = Math.max(1, Math.ceil((end - Date.now()) / 1000))
      ensure((counts.get(key) || 0) < max, 'Zu viele Anfragen. Bitte kurz warten.', 429, rest)
    },
    hit(key: string, amount = 1) {
      counts.set(key, (counts.get(key) || 0) + amount)
    },
    stop: () => clearInterval(timer),
  }
}
/** Hands out a fixed amount (bytes, places) and lets the others wait in order. */
export function budget(total: number, maxWaiting: number) {
  let free = total
  const queue: { amount: number; since: number; start: () => void }[] = []
  function next() {
    while (queue[0] && queue[0].amount <= free) {
      const { amount, start } = queue.shift()!
      free -= amount
      start()
    }
  }
  async function take(amount: number, signal?: AbortSignal) {
    ensure(!signal?.aborted, 'Abgebrochen', 400)
    ensure(queue.length < maxWaiting, 'Server ausgelastet. Bitte kurz warten.', 429)
    await new Promise<void>((resolve, reject) => {
      const entry = { amount, since: Date.now(), start: resolve }
      queue.push(entry)
      signal?.addEventListener('abort', () => {
        const i = queue.indexOf(entry)
        if (i >= 0) queue.splice(i, 1)
        reject(Object.assign(Error('Abgebrochen'), { statusCode: 400 }))
        next()
      })
      next()
    })
    let given = false
    return () => {
      if (given) return
      given = true
      free += amount
      next()
    }
  }
  /** How long the first one has been waiting, in milliseconds. */
  return Object.assign(take, { waiting: () => (queue[0] ? Date.now() - queue[0].since : 0) })
}
type Body = {
  user: string
  size: number
  lane: number
  file: boolean
  req: IncomingMessage
  from: number
  since: number
}
/**
 * Memory for request bodies, reserved before they arrive. Small ones have their own, so that saving a text never
 * waits for videos. One account gets a part of it. While others wait nobody holds it with a trickle, and the
 * longer they wait, the faster it has to go: `least` bytes per second for every `patience` milliseconds.
 */
export function bodies(least = 65536, patience = 10000) {
  const lanes = [
    { most: 1048576, share: 8 * 1048576, take: budget(16 * 1048576, 200) },
    { most: Infinity, share: 32 * 1048576, take: budget(48 * 1048576, 200) },
  ]
  const active = new Set<Body>()
  const watch = setInterval(() => {
    lanes.forEach(({ take }, lane) => {
      const waited = take.waiting() / patience,
        now = Date.now(),
        speed = (b: Body) => (b.req.socket.bytesRead - b.from) / ((now - b.since) / 1000)
      if (waited < 1) return
      const slow = [...active]
        .filter((b) => b.lane === lane && b.since && !b.req.complete && now - b.since > patience)
        .filter((b) => speed(b) < waited * least)
        .sort((a, b) => speed(a) - speed(b))
      // One place at a time: whoever is faster may still finish.
      slow[0]?.req.socket.destroy()
    })
  }, 1000)
  watch.unref()
  return {
    /** Resolves when the body may be read. The end of the response gives the memory back. */
    async reserve(user: string, size: number, file: boolean, req: IncomingMessage, res: ServerResponse) {
      // The connection may have ended during the sign-in check, then `close` never comes.
      ensure(!res.destroyed, 'Abgebrochen', 400)
      const lane = lanes.findIndex((l) => size <= l.most),
        mine = [...active].filter((b) => b.user === user),
        used = mine.reduce((n, b) => (b.lane === lane ? n + b.size : n), size)
      ensure(
        (!file || mine.filter((b) => b.file).length < 6) && used <= lanes[lane].share,
        'Zu viele gleichzeitige Übertragungen',
        429,
      )
      const body: Body = { user, size, lane, file, req, from: req.socket.bytesRead, since: 0 },
        gone = new AbortController()
      let release = () => {}
      active.add(body)
      res.once('close', () => {
        active.delete(body)
        gone.abort()
        release()
      })
      release = await lanes[lane].take(size, gone.signal)
      if (gone.signal.aborted) release()
      ensure(!gone.signal.aborted, 'Abgebrochen', 400)
      body.since = Date.now()
    },
    stop: () => clearInterval(watch),
  }
}
