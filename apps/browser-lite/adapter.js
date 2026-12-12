import { createBrowser, audio, media } from './core/index.js'
import { WispTransport } from './transport-wisp/index.js'
const origin = document.documentElement.dataset.parent
const send = (data) => parent.postMessage(data, origin)
const pending = new Map()
const status = document.querySelector('p'),
  tabs = document.querySelector('nav'),
  form = document.querySelector('form')
const address = form.elements.address
function ticket() {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    pending.set(id, { resolve, reject })
    send({ type: 'ticket', id })
    setTimeout(() => {
      if (pending.delete(id)) reject(Error('Keine Verbindung zum Desktop'))
    }, 15000)
  })
}
let started = false
window.addEventListener('message', (e) => {
  if (e.source !== parent || e.origin !== origin) return
  const job = pending.get(e.data?.id)
  if (job) {
    pending.delete(e.data.id)
    if (e.data.error) job.reject(Error('Verbindung abgelehnt'))
    else job.resolve(e.data.result)
  }
  if (!started && e.data.type === 'start') {
    started = true
    start(e.data).catch((e) => {
      status.textContent = 'WebKit konnte nicht starten. ' + e.message
    })
  }
})
class PrivateTransport extends EventTarget {
  connected = true
  constructor(url) {
    super()
    this.url = new URL(url)
  }
  openTCP(host, port) {
    let ws,
      closed = false
    const close = (reason) => {
      if (closed) return
      closed = true
      ws?.close()
      stream.onclose?.(reason)
    }
    const stream = {
      send(data) {
        if (ws?.readyState !== 1) return close('reset')
        ws.send(data)
        const check = () => {
          if (closed) return
          if (ws.bufferedAmount > 262144) setTimeout(check, 20)
          else stream.onsent?.(data.byteLength)
        }
        queueMicrotask(check)
      },
      close: () => close('closed'),
    }
    queueMicrotask(async () => {
      if (
        this.url.hostname !== host ||
        Number(this.url.port || (this.url.protocol === 'https:' ? 443 : 80)) !== port
      )
        return close('blocked')
      try {
        const grant = await ticket()
        if (closed) return
        ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/private/', [
          'bos',
          'ticket.' + grant.token,
        ])
        ws.binaryType = 'arraybuffer'
        ws.onopen = () => stream.onopen?.()
        ws.onmessage = (e) => stream.ondata?.(new Uint8Array(e.data))
        ws.onclose = () => close('closed')
        ws.onerror = () => close('unreachable')
      } catch {
        close('blocked')
      }
    })
    return stream
  }
}
async function start(options) {
  if (!crossOriginIsolated) throw Error('Cross-Origin-Isolation fehlt.')
  const grant = await ticket()
  let initial = grant.token
  const transport = options.private
    ? new PrivateTransport(grant.url)
    : new WispTransport({
        url: '/wisp/',
        token: async () => {
          const once = initial
          initial = null
          return once || (await ticket()).token
        },
      })
  const browser = await createBrowser({
    engineUrl: '/engine/',
    transport,
    storage: { persistent: false },
    services: [audio(), media()],
    serviceWorker: { url: '/sw.js' },
  })
  status.hidden = true
  browser.on('download', ({ download }) => {
    const tooLarge = () => {
      if (download.received > 16777216 || download.size > 16777216) download.cancel()
    }
    download.on('progress', tooLarge)
    download.on('done', () => {
      if (download.blob) send({ type: 'download', name: download.filename, blob: download.blob })
    })
    tooLarge()
  })
  let active
  const views = []
  function activate(t) {
    active = t
    for (const v of views) {
      v.div.hidden = t !== v
      v.view.setVisible(t === v)
      v.title.classList.toggle('active', t === v)
    }
    address.value = t.view.url || t.url || ''
  }
  function button(name, click) {
    const el = document.createElement('button')
    el.textContent = name
    el.onclick = click
    tabs.append(el)
    return el
  }
  function add(url) {
    const div = document.createElement('div')
    document.querySelector('main').append(div)
    const view = browser.createView({ container: div, url })
    const title = button('Neuer Tab', () => activate(t))
    const remove = button('×', async () => {
      if (!(await view.close({ force: true }))) return
      div.remove()
      title.remove()
      remove.remove()
      views.splice(views.indexOf(t), 1)
      if (!views.length) add(grant.url || 'about:blank')
      else activate(views.at(-1))
    })
    const t = { view, div, title, url }
    views.push(t)
    tabs.append(plus)
    view.on('title', ({ title: name }) => (title.textContent = name || 'Neuer Tab'))
    view.on('navigation', ({ url, pendingURL, loading }) => {
      if (active === t) {
        address.value = pendingURL || url
        star.textContent = '☆'
        if (loading) title.textContent = 'Wird geladen …'
        else title.textContent = view.title || url || 'Neuer Tab'
      }
    })
    view.on('open-tab', (e) => add(e.url))
    activate(t)
  }
  const plus = button('+', () => add(grant.url || 'about:blank'))
  form.onsubmit = (e) => {
    e.preventDefault()
    active.view.load(address.value)
  }
  for (const key of ['back', 'forward', 'reload'])
    document.getElementById(key).onclick = () => active.view[key]()
  const star = document.getElementById('star')
  star.hidden = options.private
  const bookmark = (url) => document.getElementById('bookmarks').append(new Option(url, url))
  options.bookmarks.forEach(bookmark)
  star.onclick = () => {
    if (/^https?:/.test(active.view.url)) {
      bookmark(active.view.url)
      send({ type: 'bookmark', url: active.view.url })
      star.textContent = '★'
    }
  }
  add(grant.url || 'https://example.com/')
  window.addEventListener('pagehide', () => {
    browser.destroy()
    transport.close?.()
  })
}
