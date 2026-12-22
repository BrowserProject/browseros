// Public, dependency-free app entry point. Load as an ES module.
const { nonce, origin } = JSON.parse(decodeURIComponent(location.hash.slice(1)))
const { port1, port2 } = new MessageChannel()
const pending = new Map(),
  listeners = new Map(),
  // The latest event of a kind waits for a listener that comes late, a state is told again
  last = new Map()
port1.onmessage = ({ data }) => {
  // The desktop passes on the keyboard as well, and before that no field here can take the focus
  if (data.event === 'activate' && !document.hasFocus()) return void settled().then(() => receive(data))
  receive(data)
}
/** The page has the focus, or a moment later will not get it. */
const settled = () =>
  new Promise((done) => {
    addEventListener('focus', done, { once: true })
    setTimeout(done, 300)
  })
function receive(data) {
  if (data.event === 'ping') return port1.postMessage('pong')
  if (data.event === 'save') return flush()
  if (data.event) {
    if (data.event === 'theme') {
      document.documentElement.dataset.theme = data.value
      document.documentElement.style.colorScheme = data.value
    }
    const list = listeners.get(data.event)
    if (!list || data.event === 'theme' || data.event === 'visibility') last.set(data.event, data.value)
    for (const fn of list || []) fn(data.value)
    if (data.event === 'activate') owed = data
    return
  }
  const job = pending.get(data.id)
  if (!job) return
  clearTimeout(job.timer)
  pending.delete(data.id)
  if (data.error) job.reject(Object.assign(new Error(data.error), { code: data.error }))
  else job.resolve(data.result)
  next()
}
// Safari lets a field here take the focus only while a key or click is handled. The app gets another turn with the
// first letter, which then arrives in the field.
let owed
parent.postMessage({ nonce, v: 1, ping: true }, origin, [port2])
// Browsers forget which field had the focus when it goes to the desktop. On a phone it would bring up the keyboard.
let field
addEventListener('focusin', (e) => (field = e.target))
addEventListener('focus', () => {
  if (document.activeElement === document.body && field?.isConnected && matchMedia('(pointer: fine)').matches)
    field.focus({ preventScroll: true })
  call('focus')
})
// The desktop sees no key that is pressed in here. What the app leaves alone and the desktop knows goes there.
addEventListener('keydown', (e) => {
  const { key, code, ctrlKey, altKey, shiftKey } = e,
    // Writes characters or moves the caret there
    inText = e.target.closest?.('input,textarea,select,[contenteditable]')
  if (
    owed &&
    (key?.length === 1 || key === 'Dead') &&
    ctrlKey === altKey &&
    !e.metaKey &&
    document.activeElement === document.body
  ) {
    receive(owed)
    owed = undefined
  }
  if (
    e.defaultPrevented ||
    e.metaKey ||
    !(ctrlKey && !altKey
      ? key === ' ' || key === 'Escape' || (shiftKey && key?.toLowerCase() === 'k')
      : altKey && !ctrlKey && (key === 'F4' || (!inText && /^(Key[DQ]|Arrow\w+)$/.test(code))))
  )
    return
  e.preventDefault()
  call('key', { key, code, ctrlKey, altKey, shiftKey }).catch(() => {})
})
// These wait for an answer of the user and so have no time limit
const patient = ['open', 'saveAs', 'write', 'writeText', 'close', 'notify', 'clipboard', 'service']
const waiting = []
// The desktop takes four calls at a time
function next() {
  while (pending.size < 4 && waiting.length) waiting.shift()()
}
function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    waiting.push(() => {
      const id = crypto.randomUUID()
      const timer =
        patient.includes(method) ||
        setTimeout(() => {
          pending.delete(id)
          reject(Object.assign(Error('TIMEOUT'), { code: 'TIMEOUT' }))
          next()
        }, 120000)
      pending.set(id, { resolve, reject, timer })
      port1.postMessage({ v: 1, id, method, params })
    })
    next()
  })
}
/** Tells a state of the window only when it changed, an app may call it on every key. */
function tell(method, key) {
  let known
  return (value) => {
    if (value === known) return Promise.resolve()
    known = value
    return call(method, { [key]: value })
  }
}
const setDirty = tell('dirty', 'dirty')
// Reads the unsaved text once a second at most and when the desktop goes to the background. The desktop says
// so: with a listener of its own a frame that hangs would keep its process, and restarting it would not help.
let read, reading
function flush() {
  clearTimeout(reading)
  reading = undefined
  const get = read
  read = undefined
  if (get) call('keepDraft', { text: get() }).catch(() => {})
}
export const os = {
  events: {
    on: (event, fn) => {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event).add(fn)
      if (last.has(event)) {
        const value = last.get(event)
        if (event !== 'theme' && event !== 'visibility') last.delete(event)
        queueMicrotask(() => fn(value))
      }
      return () => listeners.get(event).delete(fn)
    },
  },
  window: {
    setTitle: tell('title', 'title'),
    setDirty: (dirty) => {
      if (!dirty) read = undefined
      return setDirty(dirty)
    },
    close: () => call('close'),
  },
  draft: {
    get: () => call('draft'),
    keep: (fn) => {
      read = fn
      reading ??= setTimeout(flush, 1000)
      return setDirty(true)
    },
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
    saveAs: (name, data) =>
      call('saveAs', typeof data === 'string' ? { name, text: data } : { name, bytes: data }),
  },
  clipboard: { writeText: (text) => call('clipboard', { text }) },
  notifications: { show: (text) => call('notify', { text }) },
  services: { request: (name) => call('service', { name }) },
}
