import { clearStorage } from './lib/index.js'
// Everything the browser keeps belongs to one account: the files of the pages lie in a folder with
// the account's id, tabs and permissions under keys with it.
const prefix = 'lite:'
export const space = (account) => account.replaceAll('-', '')
export function store(name) {
  const key = (k) => prefix + name + ':' + k
  const memory = {}
  return {
    get(k, fallback) {
      if (!name) return memory[k] ?? fallback
      try {
        return JSON.parse(localStorage.getItem(key(k))) ?? fallback
      } catch {
        return memory[k] ?? fallback
      }
    },
    set(k, value) {
      if (!name) memory[k] = value
      else
        try {
          localStorage.setItem(key(k), JSON.stringify(value))
        } catch {
          memory[k] = value
        }
    },
    /** Forgets every entry whose name begins with `start`, except those in `keep`. */
    drop(start, keep) {
      for (const k of savedKeys())
        if (k.startsWith(key(start)) && !keep.some((name) => k === key(start + name)))
          localStorage.removeItem(k)
    },
  }
}
/** A browser may refuse all storage to a frame of another website. The mere access throws then. */
function savedKeys() {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(prefix))
  } catch {
    return []
  }
}
/** Whether this browser keeps anything for this page. The engine cannot tell a refusal from another window. */
export async function canStore() {
  try {
    void localStorage.length
    await navigator.locks?.query()
    return !!(await navigator.storage.getDirectory())
  } catch {
    return false
  }
}
// Only one engine writes the data of an account. These frames may belong to several tabs of the desktop.
let room
try {
  room = new BroadcastChannel('lite')
} catch {
  // Nothing is stored either, so there is nobody to agree with
  room = Object.assign(new EventTarget(), { postMessage() {} })
}
/** Answers other windows: `waiting()` and `using()` name the data this frame holds, `leave()` ends it. */
export const letGo = (waiting, using, leave) =>
  room.addEventListener('message', ({ data }) => {
    const { need } = data,
      name = waiting()
    if (name && [name, '*'].includes(need)) leave()
    else if (need && using() === need) room.postMessage({ used: need })
  })
/** Every engine without a window ends. */
export const release = () => room.postMessage({ need: '*' })
/** Whether a new window can have the data. An engine without a window gives it up for that. */
export async function claim(name) {
  const { held } = (await navigator.locks?.query().catch(() => null)) || { held: [] }
  if (!held.some((l) => l.name === name + '-data')) return true
  return new Promise((resolve) => {
    room.addEventListener('message', ({ data }) => data.used === name && resolve(false))
    // The one that lets go needs a moment, the engine waits for it
    setTimeout(resolve, 300, true)
    room.postMessage({ need: name })
  })
}
/** Deletes what other accounts left here, without `keep` everything. False while a window uses it. */
export async function forget(keep) {
  const names = new Set()
  const keys = savedKeys()
  for (const k of keys) names.add(k.slice(prefix.length).split(':')[0])
  try {
    for await (const name of (await navigator.storage.getDirectory()).keys()) names.add(name)
  } catch {}
  try {
    for (const k of await caches.keys()) names.add(k.split('-')[0])
  } catch {}
  names.delete(keep)
  let done = true
  for (const name of names) {
    for (const k of keys) if (k.startsWith(prefix + name + ':')) localStorage.removeItem(k)
    if (/^[a-z0-9_]{1,32}$/.test(name)) await clearStorage(name).catch(() => (done = false))
  }
  return done
}
