// Public, dependency-free app entry point. Load as an ES module.
const { nonce, origin } = JSON.parse(decodeURIComponent(location.hash.slice(1)))
const { port1, port2 } = new MessageChannel()
const pending = new Map(),
  listeners = new EventTarget()
port1.onmessage = ({ data }) => {
  if (data.event) return listeners.dispatchEvent(new CustomEvent(data.event, { detail: data.value }))
  const job = pending.get(data.id)
  if (!job) return
  clearTimeout(job.timer)
  pending.delete(data.id)
  if (data.error) job.reject(Object.assign(new Error(data.error), { code: data.error }))
  else job.resolve(data.result)
}
parent.postMessage({ nonce, v: 1 }, origin, [port2])
function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(Error('TIMEOUT'))
    }, 120000)
    pending.set(id, { resolve, reject, timer })
    port1.postMessage({ v: 1, id, method, params })
  })
}
export const os = {
  events: { on: (event, fn) => listeners.addEventListener(event, (e) => fn(e.detail)) },
  window: {
    setTitle: (title) => call('title', { title }),
    setDirty: (dirty) => call('dirty', { dirty }),
    close: () => call('close'),
  },
  storage: {
    get: (key) => call('get', { key }),
    set: (key, value) => call('set', { key, value }),
    remove: (key) => call('set', { key, value: null }),
  },
  files: {
    open: (options) => call('open', options),
    readText: (handle) => call('readText', { handle }),
    read: (handle) => call('read', { handle }),
    writeText: (handle, text, options) => call('writeText', { handle, text, ...options }),
    write: (handle, bytes, options) => call('write', { handle, bytes, ...options }),
    saveAs: (name, text) => call('saveAs', { name, text }),
  },
  clipboard: { writeText: (text) => call('clipboard', { text }) },
  notifications: { show: (text) => call('notify', { text }) },
  services: { request: (name) => call('service', { name }) },
}
