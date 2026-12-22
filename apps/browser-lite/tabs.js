import { defaultMenuItems, displayURL, linkStatus, showContextMenu, showMenu } from './lib/index.js'
import { $, element, icon, setIcon } from './icons.js'
import { send } from './host.js'
import texts from './texts.js'
import { engines, searchURL } from './address.js'
/** The running browser (null while it starts or after a crash) and its tabs. */
export const state = {
  browser: null,
  tabs: [],
  active: null,
  closed: [],
  store: null,
  /** Names the tabs of this window in there. */
  window: '',
  visible: true,
  home: '',
}
/** Filled by main.js: update(tab), notice(text, action), restart(), print(pdf, title), find(tab, result), awake(). */
export const hooks = {}
const blank = (url) => !url || url === 'about:blank'
const host = (url) => (/^https?:/.test(url) ? new URL(url).hostname : '')
const zooms = () => state.store.get('zoom', {})
class Tab {
  view = null
  title = ''
  url = ''
  icon = ''
  /** What the user asked for until its page is there. */
  restoring = null
  /** What loads as soon as the tab is in front and the engine runs. */
  pending = null
  /** Shows the start page. It costs nothing: a tab gets a view with its first address. */
  start = true
  loading = false
  progress = 0
  canGoBack = false
  canGoForward = false
  history = null
  error = null
  asks = false
  touched = false
  typed = false
  silent = false
  audible = false
  capture = false
  popups = []
  used = Date.now()
  constructor({ url = '', title = '', history = null, opener = null } = {}) {
    this.url = url
    this.title = title
    this.opener = opener
    if (url) {
      this.start = false
      this.pending = { url, history }
      this.history = history
    }
    this.label = element('span')
    this.image = element('i')
    // No buttons: a tab cannot contain any. Its keys and its menu do the same.
    this.sound = element('b', { hidden: true, ariaHidden: 'true', onclick: () => this.mute() })
    this.element = element(
      'div',
      { className: 'tab', role: 'tab', tabIndex: 0 },
      this.image,
      this.label,
      this.sound,
      element('b', { title: 'Tab schließen', ariaHidden: 'true', onclick: () => close(this) }, icon('close')),
    )
    this.element.addEventListener('mousedown', (e) => {
      if (e.button < 2) e.preventDefault()
    })
    this.element.addEventListener('click', (e) => {
      if (!e.target.closest('b')) activate(this)
    })
    this.element.addEventListener('keydown', (e) => {
      if (['Enter', ' '].includes(e.key) && e.target === this.element) activate(this)
      if (e.key === 'Delete') void close(this)
    })
    this.element.addEventListener('auxclick', (e) => {
      if (e.button === 1) void close(this)
    })
    this.element.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      showMenu(
        [
          { label: 'Neu laden', action: () => reload(this), enabled: !this.start },
          { label: 'Duplizieren', action: () => duplicate(this), enabled: !this.start },
          {
            label: this.silent ? 'Ton einschalten' : 'Stummschalten',
            action: () => this.mute(),
            enabled: !!this.view,
          },
          { separator: true },
          { label: 'Andere Tabs schließen', action: () => closeOthers(this), enabled: state.tabs.length > 1 },
          { label: 'Tab schließen', action: () => close(this) },
        ],
        { x: e.clientX, y: e.clientY },
      )
    })
    this.draw()
  }
  /** Address for the bar: the one that loads until its page is there. */
  get address() {
    return (
      this.view?.pendingURL ||
      (this.pending || this.restoring)?.url ||
      (this.start || blank(this.url) ? '' : this.url)
    )
  }
  get name() {
    if (this.start) return 'Neuer Tab'
    return this.title || (this.address ? displayURL(this.address).replace(/^https?:\/\//, '') : 'Neuer Tab')
  }
  get isActive() {
    return state.active === this
  }
  draw() {
    this.label.textContent = this.name
    this.element.title = this.name
    this.element.classList.toggle('loading', this.loading && !this.icon)
    this.element.setAttribute('aria-selected', String(this.isActive))
    const src = this.start ? '' : this.icon
    if (src !== this.shown || !this.image.firstChild) {
      this.shown = src
      const img = src && element('img', { src, alt: '' })
      if (img) img.onerror = () => img.replaceWith(icon('globe'))
      this.image.replaceChildren(img || icon('globe'))
    }
    this.sound.hidden = !this.audible && !this.silent && !this.capture
    setIcon(this.sound, this.capture ? 'record' : this.silent ? 'muted' : 'sound')
    this.sound.title = this.capture
      ? 'Kamera oder Mikrofon aktiv'
      : this.silent
        ? 'Ton einschalten'
        : 'Stummschalten'
    hooks.update?.(this)
  }
  mute() {
    this.silent = !this.silent
    this.view?.setMuted(this.silent)
    this.draw()
  }
  load(url) {
    this.start = false
    this.title = ''
    this.error = null
    if (this.view) {
      this.restoring = { url, history: null }
      this.view.load(url)
    } else {
      this.pending = { url, history: null }
      this.url = url
      if (this.isActive) this.wake()
    }
    this.draw()
  }
  /** Creates the view of a tab in front that has something to load. */
  wake() {
    if (!this.pending) return
    this.loading = true
    if (!state.browser) return this.draw()
    const { url, history } = this.pending
    this.restoring = this.pending
    this.pending = null
    this.bind(
      state.browser.createView({
        container: $('pages'),
        visible: false,
        ...(history ? { history } : { url }),
      }),
    )
    this.show(this.isActive)
    if (this.isActive) hooks.awake?.()
  }
  show(visible) {
    this.view?.setVisible(visible && state.visible && !this.start)
    this.status?.()
    this.status = visible && this.view && !this.start ? linkStatus(this.view, { root: $('pages') }) : null
  }
  /** Frees the page. The tab loads it again when it comes to the front. */
  sleep() {
    const view = this.view
    if (!view) return
    this.pending = this.restoring || { url: this.url, history: this.history }
    this.release()
    void view.close({ force: true })
  }
  release() {
    this.view = this.restoring = null
    this.loading = this.audible = this.capture = this.asks = this.touched = this.typed = false
    this.show(false)
  }
  bind(view) {
    this.view = view
    if (this.silent) view.setMuted(true)
    const on = (type, fn) =>
      view.on(type, (e) => {
        if (this.view === view) fn(e)
      })
    on('navigation', (e) => {
      if (host(e.url) !== host(this.url)) this.icon = this.dropIcon()
      this.url = e.url
      this.canGoBack = e.canGoBack
      this.canGoForward = e.canGoForward
      this.loading = e.loading
      if (!e.loading) this.restoring = null
      if (e.history) this.history = e.history
      const zoom = zooms()[host(e.url)] || 1
      if (host(e.url) !== this.zoomed) {
        this.zoomed = host(e.url)
        if (view.zoom !== zoom) view.setZoom(zoom)
      }
      this.draw()
      save()
    })
    on('commit', (e) => {
      this.restoring = null
      this.error = e.errorPage
      this.popups = []
      this.touched = this.typed = false
      this.title = ''
      hooks.find?.(this, null)
      changed()
    })
    on('first-paint', () => performance.mark('paint'))
    on('history', (e) => {
      this.history = e.history
      save()
    })
    on('title', (e) => {
      this.title = e.title
      if (e.title && !this.error) visit(this.url, e.title)
      this.draw()
      save()
    })
    on('progress', (e) => {
      this.progress = e.value
      if (this.isActive) hooks.update?.(this)
    })
    const ended = () => {
      this.loading = false
      if (!this.error) visit(this.url, this.title)
      this.draw()
    }
    on('load', ended)
    on('error', ended)
    on('icon', (e) => {
      this.dropIcon()
      this.icon = e.blob ? URL.createObjectURL(e.blob) : ''
      this.draw()
    })
    on('zoom', (e) => {
      if (this.zoomed) {
        const all = zooms()
        if (e.zoom === 1) delete all[this.zoomed]
        else all[this.zoomed] = e.zoom
        state.store.set('zoom', all)
      }
      hooks.update?.(this)
    })
    on('media-state', (e) => {
      this.audible = e.audible
      this.draw()
    })
    on('capture-state', (e) => {
      this.capture = e.active
      this.draw()
    })
    on('beforeunload-state', (e) => {
      this.asks = e.hasListener
      changed()
    })
    on('user-activation', () => {
      this.touched = true
      changed()
    })
    on('popup-blocked', (e) => {
      if (e.url) this.popups.push(e)
      hooks.update?.(this)
    })
    on('open-tab', (e) => open(e.url, { opener: this, front: e.disposition !== 'background' }))
    on('external-url', ({ url }) =>
      hooks.notice?.('Mit einer App auf diesem Gerät öffnen?', [
        'Öffnen',
        () => window.open(url, '_blank', 'noopener'),
      ]),
    )
    on('files-skipped', ({ files }) =>
      hooks.notice?.(
        'Nicht hochgeladen: ' +
          files
            .map((f) => f.name)
            .join(', ')
            .slice(0, 200),
      ),
    )
    on('focus-request', () => activate(this))
    on('find', (e) => hooks.find?.(this, e))
    on('print', (e) => hooks.print?.(e.pdf, e.title))
    on('unhandled-key', (e) => {
      if (this.isActive) hooks.key?.(e)
    })
    on('context-menu', (info) => {
      const engine = state.store.get('engine', 'bing')
      showContextMenu(
        view,
        info,
        defaultMenuItems(
          view,
          info,
          {
            openTab: (url) => {
              const tab = open(url, { opener: this, front: false })
              if (info.touch) hooks.notice?.('In neuem Tab geöffnet', ['Anzeigen', () => activate(tab)])
            },
            search: {
              engine: engines[engine][0],
              open: (text) => open(searchURL(engine, text), { opener: this }),
            },
          },
          { texts },
        ),
        { texts },
      )
    })
    view.on('close', () => {
      if (this.view === view) remove(this)
    })
  }
  dropIcon() {
    if (this.icon.startsWith('blob:')) URL.revokeObjectURL(this.icon)
    return ''
  }
}
export const tabOf = (view) => state.tabs.find((t) => t.view === view)
function visit(url, title) {
  if (!/^https?:/.test(url)) return
  const all = state.store.get('visits', []).filter((v) => v.url !== url)
  state.store.set('visits', [{ url, title }, ...all].slice(0, 400))
}
function add(tab, after) {
  const at = after ? state.tabs.indexOf(after) + 1 : state.tabs.length
  state.tabs.splice(at, 0, tab)
  if (after) after.element.after(tab.element)
  else $('tabs').append(tab.element)
  hooks.update?.(tab)
  return tab
}
/** A new tab, without an address with the start page. */
export function open(url = state.home, { opener = null, front = true, title, history } = {}) {
  let after = opener
  // Links opened in the background keep the order of the clicks
  if (opener && !front) after = state.tabs.findLast((t) => t.opener === opener) || opener
  const tab = add(new Tab({ url, title, history, opener }), after)
  if (front) activate(tab)
  // A link opened in the background loads there
  else if (opener) tab.wake()
  save()
  return tab
}
/** A window the page opened: the engine already made its view. */
export function adopt(view, opener) {
  const from = tabOf(opener) || state.active
  const tab = new Tab({ opener: from })
  tab.start = false
  view.attach($('pages'))
  tab.bind(view)
  tab.url = view.url
  add(tab, from)
  activate(tab)
}
export function activate(tab) {
  const last = state.active
  if (last === tab) return
  state.active = tab
  if (last) {
    last.used = Date.now()
    // Nothing loads there before the engine runs and the tab is in front again
    if (!last.view) last.loading = false
    last.show(false)
    last.draw()
  }
  tab.used = Date.now()
  tab.wake()
  tab.show(true)
  tab.draw()
  tab.element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  hooks.activated?.(tab)
  save()
}
/** Like in every browser a page may ask before it goes. */
export async function close(tab) {
  if (!tab.view) return remove(tab)
  if (tab.asks && tab.touched) activate(tab)
  await tab.view.close()
}
function remove(tab) {
  const at = state.tabs.indexOf(tab)
  if (at < 0) return
  if (tab.address) {
    state.closed.push({ ...entry(tab), at })
    if (state.closed.length > 20) state.closed.shift()
  }
  state.tabs.splice(at, 1)
  tab.release()
  tab.dropIcon()
  tab.element.remove()
  if (state.active === tab) {
    state.active = null
    const next = (state.tabs.includes(tab.opener) && tab.opener) || state.tabs[at] || state.tabs[at - 1]
    if (next) activate(next)
    else open()
  } else hooks.update?.(state.active)
  changed()
  save()
}
export async function closeOthers(tab) {
  activate(tab)
  for (const other of state.tabs.filter((t) => t !== tab)) await close(other)
}
export function duplicate(tab) {
  open(tab.address, { opener: tab, title: tab.title, history: tab.history })
}
export function reopen() {
  const last = state.closed.pop()
  if (last) open(last.url, { title: last.title, history: last.history, opener: state.tabs[last.at - 1] })
}
export function reload(tab, bypassCache = false) {
  if (!state.browser) return hooks.restart?.()
  if (tab.view) tab.view.reload({ bypassCache })
  else tab.wake()
}
export function back(tab) {
  if (tab.start) return
  if (tab.canGoBack) tab.view?.back()
  else if (tab.view && !tab.opener) {
    // The start page lies before the first address
    tab.start = true
    tab.show(false)
    tab.draw()
    hooks.activated?.(tab)
  } else if (state.tabs.includes(tab.opener)) void close(tab)
}
export function forward(tab) {
  if (!tab.start) return tab.view?.forward()
  if (!tab.view) return
  tab.start = false
  tab.show(true)
  tab.draw()
  hooks.activated?.(tab)
}
export const step = (offset) => {
  const { tabs, active } = state
  if (tabs.length > 1) activate(tabs[(tabs.indexOf(active) + offset + tabs.length) % tabs.length])
}
/** Frees the page that was not used for the longest time. False when none is left. */
export function discard() {
  const tab = state.tabs
    .filter((t) => t.view && !t.isActive && !t.audible && !t.capture && !(t.asks && t.touched))
    .sort((a, b) => a.used - b.used)[0]
  tab?.sleep()
  return !!tab
}
/** The window is gone: ends every page without asking. */
export function clear() {
  clearTimeout(timer)
  for (const tab of state.tabs.splice(0)) {
    const { view } = tab
    tab.release()
    void view?.close({ force: true })
    tab.dropIcon()
    tab.element.remove()
  }
  state.active = null
  state.closed.length = 0
  dirty = false
}
/** The engine is gone and with it every view. The tabs stay and load again after a restart. */
export function suspend() {
  for (const tab of state.tabs) {
    if (tab.view) tab.pending = tab.restoring || { url: tab.url, history: tab.history }
    if (tab.start) tab.pending = null
    tab.release()
    tab.draw()
  }
}
function entry(tab) {
  const { url, history } = tab.pending || tab.restoring || tab
  const start = Math.max(0, (history?.index || 0) - 20)
  return {
    url,
    title: tab.title,
    history: history?.entries.length
      ? { index: history.index - start, entries: history.entries.slice(start, start + 25) }
      : null,
  }
}
let timer
export function save(now) {
  clearTimeout(timer)
  const write = () => {
    if (state.home || !state.tabs.length) return
    const tabs = state.tabs.filter((t) => /^(https?|view-source):/.test(entry(t).url) && !t.start)
    const saved = { tabs: tabs.map(entry), active: tabs.indexOf(state.active) }
    // For the next new window, and for this one after the desktop loads again
    state.store?.set('tabs', saved)
    if (state.window) state.store?.set('tabs:' + state.window, saved)
  }
  if (now) write()
  else timer = setTimeout(write, 400)
}
/** The tabs of this window or, with `last`, of the last one, without what does not look like one. */
export function restore(last) {
  const saved = state.store.get('tabs:' + state.window, null) || (last && state.store.get('tabs', null))
  const good = (t) => {
    if (typeof t?.url !== 'string' || !/^(https?|view-source):/.test(t.url)) return false
    const h = t.history
    if (
      h &&
      !(Array.isArray(h.entries) && h.entries[h.index] && h.entries.every((e) => typeof e?.url === 'string'))
    )
      t.history = null
    return true
  }
  if (!Array.isArray(saved?.tabs)) return false
  const tabs = saved.tabs.map((t) => good(t) && add(new Tab(t)))
  const front = tabs[saved.active] || null
  // The start page was in front
  activate(front || add(new Tab()))
  return tabs.some(Boolean)
}
/** Many pages ask before they go once somebody clicked. The desktop warns only where somebody wrote something. */
export function typed() {
  const tab = state.active
  if (!tab?.view || tab.typed) return
  tab.typed = true
  changed()
}
let dirty = false
function changed() {
  const next = state.tabs.some((t) => t.asks && t.typed)
  if (next !== dirty) send('dirty', { value: (dirty = next) })
}
