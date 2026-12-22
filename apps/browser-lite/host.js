// The channel to the desktop. Nothing else may talk to this page.
const origin = document.documentElement.dataset.parent
const pending = new Map(),
  listeners = new Map()
export const send = (type, data) => parent.postMessage({ type, ...data }, origin)
/** What went wrong, in words for people. Other errors belong into the log. */
export class Refusal extends Error {}
export const on = (type, fn) => listeners.set(type, fn)
/** Asks the desktop. `time` 0 waits for the user as long as it takes. */
export function ask(type, data, time = 15000) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    const timer =
      time &&
      setTimeout(() => {
        pending.delete(id)
        reject(new Refusal('Keine Verbindung zum Desktop'))
      }, time)
    pending.set(id, { resolve, reject, timer })
    send(type, { ...data, id })
  })
}
addEventListener('message', ({ source, origin: from, data }) => {
  if (source !== parent || from !== origin || !data) return
  const job = pending.get(data.id)
  if (job) {
    pending.delete(data.id)
    clearTimeout(job.timer)
    if (data.error)
      job.reject(new Refusal(typeof data.error === 'string' ? data.error : 'Verbindung abgelehnt'))
    else job.resolve(data.result)
  } else listeners.get(data.type)?.(data)
})
