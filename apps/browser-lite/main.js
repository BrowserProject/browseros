import './quirks.js'
import {
  audio,
  capture,
  closeNewest,
  closeWatched,
  colorPicker,
  createBrowser,
  dataListPopup,
  dateTimePicker,
  devices,
  displayHost,
  displayURL,
  fileChooser,
  loginPrompt,
  media,
  onCloseWatchedChange,
  pageDialogs,
  permissionPrompt,
  selectPopup,
  showMenu,
  watchClose,
  WispTransport,
} from './lib/index.js'
import { $, element, icon, setIcon } from './icons.js'
import { ask, on, Refusal, send } from './host.js'
import { PrivateTransport } from './relay.js'
import { canStore, claim, forget, space, store, letGo } from './store.js'
import { addressBar, engines } from './address.js'
import * as downloads from './downloads.js'
import * as tabs from './tabs.js'
import texts, { permissionNames } from './texts.js'
import errorPage from './errorpage.js'
const { state, hooks } = tabs
const ticket = () => ask('ticket')
const root = document.documentElement
const pages = $('pages'),
  field = $('address')
let options,
  transport,
  // Without a window: the engine runs and waits for the next one
  parked = false,
  // Whether this engine writes the data of the account
  saves = true,
  warming,
  bookmarks = [],
  early = '',
  lastCrash = 0,
  starting = 0
for (const el of document.querySelectorAll('[data-icon]')) {
  setIcon(el, el.dataset.icon)
  el.setAttribute('aria-label', el.title)
}

// Messages, panel and notices
function message(title, text, ...actions) {
  $('message').replaceChildren(
    element(
      'div',
      {},
      element('h2', { textContent: title }),
      element('p', { textContent: text }),
      ...actions.map(([label, run], i) =>
        element('button', { className: i ? '' : 'primary', textContent: label, onclick: run }),
      ),
    ),
  )
  $('message').hidden = false
}
const hideMessage = () => ($('message').hidden = true)
let noticeTimer
function notice(text, action) {
  clearTimeout(noticeTimer)
  const toast = $('toast')
  const hide = () => (toast.hidden = true)
  toast.replaceChildren(element('span', { textContent: text }))
  if (action)
    toast.append(
      element('button', {
        textContent: action[0],
        onclick: () => {
          hide()
          action[1]()
        },
      }),
    )
  toast.append(element('button', { title: 'Schließen', onclick: hide }, icon('close')))
  toast.hidden = false
  noticeTimer = setTimeout(hide, action ? 9000 : 6000)
}
let panel
/** One box over the page: tabs, downloads, website, file choice. `render` runs again on redraw(). */
function openPanel(title, render, closed) {
  panel?.close()
  const box = $('panel')
  const draw = () =>
    box.replaceChildren(
      element(
        'header',
        {},
        element('h2', { textContent: title }),
        element('button', { title: 'Schließen', onclick: () => close() }, icon('close')),
      ),
      ...render(),
    )
  const outside = (e) => {
    if (!box.contains(e.target)) close()
  }
  const close = () => {
    if (panel !== mine) return
    panel = null
    box.hidden = true
    box.replaceChildren()
    removeEventListener('pointerdown', outside, true)
    unwatch()
    closed?.()
  }
  const unwatch = watchClose(() => close())
  const mine = (panel = { title, draw, close })
  box.setAttribute('aria-label', title)
  draw()
  box.hidden = false
  setTimeout(() => panel === mine && addEventListener('pointerdown', outside, true))
  box.querySelector('button:not([aria-label="Schließen"])')?.focus({ preventScroll: true })
  return close
}

// Toolbar
const focusPage = () => {
  const tab = state.active
  const dialog =
    tab?.view && document.querySelector(`.bl-page-dialog[data-bl-view="${tab.view.id}"] :is(input, .bl-ok)`)
  if (!state.focused || (state.taken && !document.hasFocus())) return
  if (dialog) dialog.focus({ preventScroll: true })
  else if (tab?.view && !tab.start) tab.view.focus()
  // No keyboard on a phone before the user asks for one
  else if (tab?.start && matchMedia('(pointer: fine)').matches) field.focus()
}
const nowhere = () => !document.activeElement || document.activeElement === document.body
/** Safari lets no field here take the focus before a key or click. The address gets the key, so it looks like it. */
const mark = () =>
  root.toggleAttribute(
    'data-keys',
    document.hasFocus() &&
      nowhere() &&
      matchMedia('(pointer: fine)').matches &&
      !!(state.active?.start || field.dataset.edited),
  )
for (const type of ['focusin', 'focusout', 'focus', 'blur'])
  addEventListener(type, () => queueMicrotask(mark))
/** Somebody types and nothing here has the focus: the page or the address gets the keys. */
function catchKeys() {
  if (!nowhere()) return
  focusPage()
  if (nowhere()) field.focus()
}
function update(tab) {
  $('count').firstChild.textContent = state.tabs.length
  if (panel?.title === 'Tabs') panel.draw()
  if (!tab || tab !== state.active) return
  if (!field.dataset.edited) {
    // Without focus what counts of the address: the host first
    const full = tab.address ? displayURL(tab.address) : ''
    const text =
      document.activeElement === field
        ? full
        : full.replace(/^https?:\/\/(www\.)?/, '').replace(/^([^/]+)\/$/, '$1')
    if (field.value !== text) field.value = text
  }
  const secure = tab.address.startsWith('https:') && !tab.error
  setIcon($('site'), !tab.address ? 'search' : secure ? 'lock' : 'warning')
  $('site').classList.toggle('insecure', !!tab.address && !secure)
  $('back').disabled = tab.start || !(tab.canGoBack || (tab.view && !options?.private) || tab.opener)
  $('forward').disabled = tab.start ? !tab.view : !tab.canGoForward
  $('reload').disabled = tab.start
  setIcon($('reload'), tab.loading ? 'close' : 'reload')
  $('reload').title = tab.loading ? 'Laden abbrechen' : 'Neu laden'
  $('reload').setAttribute('aria-label', $('reload').title)
  const marked = bookmarks.includes(tab.address)
  $('star').disabled = !/^https?:/.test(tab.address)
  $('star').classList.toggle('on', marked)
  $('star').title = marked ? 'Lesezeichen entfernen' : 'Lesezeichen setzen'
  $('star').setAttribute('aria-label', $('star').title)
  $('popups').hidden = !tab.popups.length
  $('progress').hidden = !tab.loading || tab.start
  $('progress').style.transform = `scaleX(${Math.max(0.08, tab.progress)})`
  $('start').hidden = !tab.start
  mark()
  send('title', { title: tab.start ? '' : tab.name.slice(0, 120) })
  steps()
}
hooks.update = update
/** Tells the desktop, which owns the back button of the device, how often it does something here. */
let told = 0
function steps() {
  const tab = state.active
  const pages = !tab || $('back').disabled ? 0 : 1 + (tab.canGoBack ? tab.history?.index || 0 : 0)
  const now = pages + (closeWatched() ? 1 : 0)
  if (now !== told) send('back', { steps: (told = now) })
}
onCloseWatchedChange(() => queueMicrotask(steps))
on('back', () => {
  if (!closeNewest() && state.active && !$('back').disabled) tabs.back(state.active)
})
// An address typed before the engine ran: its page gets the keyboard as soon as it exists
hooks.awake = () => document.hasFocus() && document.activeElement === document.body && focusPage()
hooks.notice = notice
hooks.activated = (tab) => {
  field.dataset.edited = ''
  endFind()
  tiles()
  for (const el of document.querySelectorAll('.bl-page-dialog, .bl-permission-prompt, .bl-login-prompt'))
    el.hidden = el.dataset.blView !== String(tab.view?.id)
  focusPage()
  update(tab)
}
function tiles() {
  const marks = bookmarks.slice(0, 24),
    host = (url) => new URL(url).host,
    seen = new Set(marks.map(host))
  // The start page of each site visited last fills the first two rows
  const last = (options?.private ? [] : state.store?.get('visits', []) || [])
    .map((v) => v.url)
    .filter((url) => !seen.has(host(url)) && seen.add(host(url)))
    .slice(0, Math.max(0, 12 - marks.length))
    .map((url) => new URL(url).origin + '/')
  $('hint').hidden = !!marks.length || !!last.length || !!options?.private
  $('tiles').replaceChildren(
    ...[...marks, ...last].map((url) => {
      const name = displayHost(new URL(url).hostname).replace(/^www\./, '')
      const tile = element(
        'button',
        { onclick: () => state.active.load(url) },
        element('i', { textContent: name[0].toUpperCase() }),
        element('span', { textContent: name }),
      )
      tile.title = displayURL(url)
      tile.oncontextmenu = (e) => {
        e.preventDefault()
        showMenu(
          [
            {
              label: texts.openLinkInNewTab,
              action: () => tabs.open(url, { opener: state.active, front: false }),
            },
            marks.includes(url)
              ? { label: 'Lesezeichen entfernen', action: () => bookmark(url, false) }
              : { label: 'Lesezeichen setzen', action: () => bookmark(url, true) },
          ],
          { x: e.clientX, y: e.clientY },
        )
      }
      return tile
    }),
  )
}
function bookmark(url, add) {
  bookmarks = add ? [url, ...bookmarks.filter((b) => b !== url)] : bookmarks.filter((b) => b !== url)
  send('bookmark', { url, remove: !add })
  tiles()
  update(state.active)
}
addressBar({
  engine: () => (options?.private ? '' : (state.store?.get('engine', 'bing') ?? 'bing')),
  bookmarks: () => bookmarks,
  visits: () => state.store?.get('visits', []) || [],
  typing: (url) => state.browser?.preconnect(url),
  show: () => update(state.active),
  leave() {
    update(state.active)
    field.select()
  },
  go(url) {
    if (crashed) restart()
    // Typed before the desktop said for whom this window is
    if (!state.active) early = url
    else state.active.load(url)
    focusPage()
  },
})
/** Like in other browsers a press on a button leaves the keyboard with the page. */
function button(id, run) {
  $(id).addEventListener('mousedown', (e) => e.preventDefault())
  $(id).addEventListener('click', (e) => {
    if (options) run(e)
  })
}
button('add', () => tabs.open())
button('back', () => tabs.back(state.active))
button('forward', () => tabs.forward(state.active))
button('reload', () => (state.active.loading ? state.active.view?.stop() : tabs.reload(state.active)))
button('star', () => bookmark(state.active.address, !bookmarks.includes(state.active.address)))
button('popups', () => {
  const tab = state.active,
    [{ origin }] = tab.popups
  openPanel('Pop-up blockiert', () => [
    element('p', {
      textContent:
        (URL.canParse(origin) ? displayHost(new URL(origin).host) : texts.thisPage) +
        ' wollte ein Fenster öffnen.',
    }),
    ...tab.popups.slice(-5).map(({ url }) =>
      element('button', {
        className: 'link',
        textContent: displayURL(url),
        onclick: () => tabs.open(url, { opener: tab }),
      }),
    ),
    element('button', {
      textContent: 'Pop-ups dieser Website immer erlauben',
      onclick() {
        state.browser?.setPermission(origin, 'popups', 'grant')
        panel.close()
      },
    }),
  ])
})
button('files', () => openPanel('Downloads', downloads.view))
button('count', () =>
  openPanel('Tabs', () => [
    ...state.tabs.map((tab) =>
      element(
        'div',
        { className: 'row' + (tab.isActive ? ' on' : '') },
        tab.icon && !tab.start ? element('img', { src: tab.icon, alt: '' }) : icon('globe'),
        element('button', {
          className: 'wide',
          textContent: tab.name,
          onclick() {
            panel.close()
            tabs.activate(tab)
          },
        }),
        element('button', { title: 'Tab schließen', onclick: () => tabs.close(tab) }, icon('close')),
      ),
    ),
    element('button', {
      textContent: 'Neuer Tab',
      className: 'primary',
      onclick() {
        panel.close()
        tabs.open()
      },
    }),
  ]),
)
button('site', () => {
  const tab = state.active
  if (!tab.address) return field.focus()
  if (!/^https?:/.test(tab.address)) return
  const { origin, host, protocol } = new URL(tab.address)
  openPanel(displayHost(host), () => {
    const saved = permissions.of(origin)
    return [
      element('p', {
        textContent:
          tab.error === 'certificate'
            ? 'Das Zertifikat ist ungültig.'
            : protocol === 'https:'
              ? 'Die Verbindung ist verschlüsselt.'
              : 'Die Verbindung ist nicht verschlüsselt. Gib hier keine Passwörter ein.',
      }),
      ...saved.map(([kind, value]) =>
        element(
          'div',
          { className: 'row' },
          element('span', {
            textContent: (permissionNames[kind] || kind) + (value === 'grant' ? ': erlaubt' : ': blockiert'),
          }),
          element('button', {
            textContent: 'Zurücksetzen',
            onclick() {
              state.browser?.setPermission(origin, kind, null)
              panel.draw()
            },
          }),
        ),
      ),
      ...(saved.length ? [] : [element('small', { textContent: 'Keine gespeicherten Berechtigungen.' })]),
    ]
  })
})
const levels = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]
function zoom(direction) {
  const view = state.active?.view
  if (!view) return
  const next =
    direction > 0 ? levels.find((z) => z > view.zoom + 0.01) : levels.findLast((z) => z < view.zoom - 0.01)
  view.setZoom(direction ? next || view.zoom : 1)
}
button('menu', () => {
  const tab = state.active,
    view = tab.start ? null : tab.view,
    at = $('menu').getBoundingClientRect(),
    engine = state.store.get('engine', 'bing')
  const line = { separator: true }
  const place = { x: at.right, y: at.bottom + 4 }
  showMenu(
    [
      { label: 'Neuer Tab', action: () => void tabs.open() },
      { label: 'Geschlossenen Tab öffnen', action: tabs.reopen, enabled: !!state.closed.length },
      line,
      { label: 'Auf der Seite suchen', action: openFind, enabled: !!view },
      { label: 'Vergrößern', action: () => zoom(1), enabled: !!view },
      { label: 'Verkleinern', action: () => zoom(-1), enabled: !!view },
      ...(view && view.zoom !== 1
        ? [{ label: `Zoom zurücksetzen (${Math.round(view.zoom * 100)} %)`, action: () => zoom(0) }]
        : []),
      ...(document.fullscreenEnabled
        ? [
            {
              label: 'Vollbild',
              checked: !!document.fullscreenElement,
              action: () =>
                document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen(),
            },
          ]
        : []),
      line,
      { label: 'Seite speichern', action: () => view.savePage(), enabled: !!view },
      { label: 'Drucken oder als PDF sichern', action: () => view.print(), enabled: !!view },
      { label: 'Downloads', action: () => void openPanel('Downloads', downloads.view) },
      line,
      {
        label: 'Suchmaschine: ' + engines[engine][0],
        action: () =>
          void showMenu(
            Object.entries(engines).map(([id, [label]]) => ({
              label,
              checked: id === engine,
              action: () => state.store.set('engine', id),
            })),
            place,
          ),
      },
      { label: 'Browserdaten löschen', action: clearData, enabled: !options.private },
    ],
    place,
  )
})

// Find in page
const find = $('find'),
  query = find.querySelector('input'),
  count = find.querySelector('span')
let findTimer
function openFind() {
  if (!state.active?.view || state.active.start) return
  find.hidden = false
  query.focus()
  query.select()
}
function endFind() {
  if (find.hidden) return
  clearTimeout(findTimer)
  find.hidden = true
  count.textContent = ''
  for (const t of state.tabs) t.view?.stopFind()
}
const search = (backwards, again) => state.active?.view?.find(query.value, { backwards, again })
query.addEventListener('input', () => {
  count.textContent = ''
  clearTimeout(findTimer)
  findTimer = setTimeout(() => search(false, false), 150)
})
find.addEventListener('submit', (e) => {
  e.preventDefault()
  search(false, true)
})
find.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.shiftKey) {
    e.preventDefault()
    search(true, true)
  }
  if (e.key === 'Escape') {
    endFind()
    focusPage()
  }
})
$('previous').onclick = () => search(true, true)
$('endfind').onclick = () => {
  endFind()
  focusPage()
}
hooks.find = (tab, result) => {
  if (!tab.isActive) return
  // Another page
  if (!result) {
    if (document.activeElement !== field) field.dataset.edited = ''
    return endFind()
  }
  if (result.text !== query.value) return
  count.textContent = !result.text
    ? ''
    : result.matches
      ? `${result.index || 1} von ${result.matches}${result.more ? '+' : ''}`
      : 'Keine Treffer'
}
hooks.print = (pdf, title) => {
  const name = (title || 'Seite').replace(/[\\/:*?"<>|]/g, ' ').slice(0, 100) + '.pdf'
  openPanel('Drucken', () => [
    element('p', { textContent: name }),
    element('button', {
      className: 'primary',
      textContent: 'PDF zum Drucken öffnen',
      onclick() {
        const url = URL.createObjectURL(pdf)
        window.open(url, '_blank')
        setTimeout(() => URL.revokeObjectURL(url), 60000)
        panel.close()
      },
    }),
    element('button', {
      textContent: 'In Downloads speichern',
      onclick() {
        panel.close()
        void downloads.saved(name, pdf)
      },
    }),
  ])
}

// Keyboard: the page gets a key first, like in Chrome (`unhandled-key`)
function shortcut(e) {
  const ctrl = e.ctrlKey || e.metaKey,
    key = e.key?.length === 1 ? e.key.toLowerCase() : e.key,
    tab = state.active
  if (e.altKey && !ctrl)
    return { ArrowLeft: () => tabs.back(tab), ArrowRight: () => tabs.forward(tab), d: () => field.focus() }[
      key
    ]
  if (!ctrl)
    return {
      F5: () => tabs.reload(tab, e.shiftKey),
      F3: () => (find.hidden ? openFind() : search(e.shiftKey, true)),
      F6: () => field.focus(),
      Escape: tab?.loading && !tab.start ? () => tab.view?.stop() : undefined,
    }[key]
  if (e.altKey) return
  return {
    t: () => (e.shiftKey ? tabs.reopen() : tabs.open()),
    w: () => tabs.close(tab),
    l: () => field.focus(),
    k: e.shiftKey ? undefined : () => field.focus(),
    f: openFind,
    g: () => search(e.shiftKey, true),
    r: () => tabs.reload(tab, e.shiftKey),
    F5: () => tabs.reload(tab, true),
    d: () => $('star').click(),
    p: () => tab.view?.print(),
    s: () => tab.view?.savePage(),
    u: () => tab.view?.viewSource(),
    j: () => openPanel('Downloads', downloads.view),
    '+': () => zoom(1),
    '=': () => zoom(1),
    '-': () => zoom(-1),
    0: () => zoom(0),
    Tab: () => tabs.step(e.shiftKey ? -1 : 1),
    PageDown: () => tabs.step(1),
    PageUp: () => tabs.step(-1),
  }[key]
}
/** Neither the page nor the browser wanted it, but the desktop does. */
function pass(e) {
  const { key = '', code = '', ctrlKey, altKey, shiftKey } = e
  const known =
    ctrlKey && !altKey
      ? key === ' ' || key === 'Escape' || (shiftKey && key.toLowerCase() === 'k')
      : altKey && !ctrlKey && (key === 'F4' || code === 'KeyQ')
  if (known && !e.metaKey) send('key', { key, code, ctrlKey, altKey, shiftKey })
  return known
}
hooks.key = (e) => {
  const run = shortcut(e)
  if (run) run()
  else pass(e)
}
addEventListener('keydown', (e) => {
  if (e.isComposing || e.defaultPrevented || typeof e.key !== 'string') return
  if (document.querySelector('.bl-select-popup, .bl-context-menu')) return
  if (e.key === 'Escape' && panel) return panel.close()
  const run = options && shortcut(e)
  // Moves the focus before the letter arrives, which then goes to the field
  if (!run && !state.active?.view?.focused && pass(e)) return e.preventDefault()
  if (!run) return e.key?.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && catchKeys()
  // The host browser must not run its own action (F5 would load the desktop again)
  if (e.key !== 'Escape') e.preventDefault()
  if (state.active?.view?.focused) return
  run()
})

/**
 * Keys that reached the desktop although this window is in front: typed before this page was there, or in a
 * browser that does not let a frame take the focus itself (Safari).
 */
function type(keys) {
  for (const key of keys) {
    catchKeys()
    // Without the focus, which not every browser gives a frame, only the address can take them
    const at = nowhere() ? field : document.activeElement
    const fire = (type) =>
      at.dispatchEvent(new KeyboardEvent(type, { ...key, bubbles: true, cancelable: true }))
    const insert = (text, back) => {
      if (at !== field) return void document.execCommand(back ? 'delete' : 'insertText', false, text)
      const { selectionStart: from, selectionEnd: to } = field
      field.setRangeText(text, back && from === to ? Math.max(0, from - 1) : from, to, 'end')
      field.dispatchEvent(new InputEvent('input', { bubbles: true }))
    }
    if (fire('keydown')) {
      if (key.key.length === 1) insert(key.key)
      else if (key.key === 'Backspace') insert('', true)
      else if (key.key === 'Enter' && at.form) at.form.requestSubmit()
    }
    fire('keyup')
  }
}
/**
 * What is typed in here waits (check.js) until the desktop has handed over the keys it got before: at the start and
 * whenever the keyboard comes from there. So all of them go the same way, in their order.
 */
const waiting = window.liteKeys
let handover
function settle(list = []) {
  clearTimeout(handover)
  waiting.settled = true
  type([...list, ...waiting.splice(0)])
}
on('keys', ({ list }) => (state.active ? settle(list) : waiting.push(...list)))

// The page writes through a hidden field of its view
pages.addEventListener(
  'keydown',
  (e) => state.active?.view?.focused && e.key?.length === 1 && !e.ctrlKey && !e.metaKey && tabs.typed(),
  true,
)
pages.addEventListener('compositionend', () => state.active?.view?.focused && tabs.typed(), true)
// Permissions of the websites, kept per account
const permissions = {
  all: () => state.store.get('permissions', []),
  of: (origin) => permissions.all().flatMap(([o, kind, value]) => (o === origin ? [[kind, value]] : [])),
  entries: () => permissions.all(),
  set(origin, kind, value) {
    const rest = permissions.all().filter(([o, k]) => o !== origin || k !== kind)
    state.store.set('permissions', value ? [...rest, [origin, kind, value]] : rest)
  },
}
/** Files come from the device or from BrowserOS. */
function chooseFiles(request) {
  const native = fileChooser({ texts, root: pages }).fileChooser
  return new Promise((resolve) => {
    let done = false
    const finish = (files) => {
      done = true
      close()
      resolve(files)
    }
    const input = element('input', {
      type: 'file',
      multiple: request.multiple,
      accept: request.accept,
      hidden: true,
    })
    input.onchange = () => finish([...input.files])
    const close = openPanel(
      request.multiple ? 'Dateien hochladen' : 'Datei hochladen',
      () => [
        input,
        element('button', {
          className: 'primary',
          textContent: 'Von diesem Gerät',
          onclick: () => (native ? finish(native(request)) : input.click()),
        }),
        element('button', {
          textContent: 'Aus BrowserOS',
          onclick() {
            done = true
            close()
            ask('files', { accept: request.accept, multiple: request.multiple }, 0).then(resolve, () =>
              resolve(null),
            )
          },
        }),
      ],
      () => done || resolve(null),
    )
    request.signal.addEventListener('abort', () => finish(null))
  })
}
/**
 * The engine asks again for the same list when only the look of its field changed, for example because the
 * pointer left it for the list. The open one stays then: a click that has just begun in it would get lost.
 */
function steady(show) {
  let open
  return (request) => {
    const { view, rect, items, selectedIndex, signal } = request
    const key = JSON.stringify([view.id, rect, items, selectedIndex])
    if (open?.key !== key) {
      const end = new AbortController(),
        mine = (open = { key, end })
      mine.answer = show({ ...request, signal: end.signal }).finally(() => {
        if (open === mine) open = undefined
      })
    }
    const mine = open
    mine.signal = signal
    // The next question follows at once
    signal.addEventListener('abort', () => queueMicrotask(() => mine.signal === signal && mine.end.abort()))
    return mine.answer
  }
}
function handlers() {
  const ui = { texts, root: pages }
  const { dialog } = pageDialogs(ui)
  return {
    selectPopup: steady(selectPopup(ui).selectPopup),
    ...dataListPopup(ui),
    ...colorPicker(ui),
    ...dateTimePicker(ui),
    ...permissionPrompt(ui),
    ...loginPrompt(ui),
    fileChooser: chooseFiles,
    dialog(request) {
      const tab = tabs.tabOf(request.view)
      if (tab?.isActive) return dialog(request)
      // A tab in the background must not stop anybody
      return request.type === 'beforeunload' ? true : request.type === 'prompt' ? null : false
    },
  }
}

// Start, crash and end of the engine
let crashed = false,
  broken = false
// The version of the engine that this browser has already loaded once
const loadedOnce = () => {
  try {
    return localStorage.getItem('engine') === root.dataset.engine
  } catch {
    return false
  }
}
function progress({ phase, loaded, total }) {
  if (state.browser) return
  const [text, bar] = $('boot').children
  text.textContent =
    phase === 'download' && !loadedOnce()
      ? 'Browser wird geladen, nur beim ersten Mal …'
      : 'Browser wird gestartet …'
  if (phase === 'download' && total) bar.value = loaded / total
  else bar.removeAttribute('value')
  $('boot').hidden = false
}
// The desktop says it with the window, which may be there before the engine
let dark = false
const forgetful =
  'Dieser Browser speichert hier keine Websitedaten. Anmeldungen gelten nur, bis du das Fenster schließt.'
const second =
  'Ein weiteres Browserfenster ist offen. Anmeldungen in diesem Fenster gelten nur bis zum Schließen.'
/**
 * On an iPhone or iPad compiled scripts of the websites cost more than they bring: their calls nest on the stack of
 * the thread, which Safari fills after some 60 of them (seen on github.com). Pages load as fast without.
 */
const appleMobile =
  /iP(hone|ad|od)/.test(navigator.userAgent) ||
  (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)
async function start() {
  performance.mark('start')
  const run = ++starting
  const restarted = crashed
  crashed = broken = false
  // After a crash the message stays until the engine runs again
  if (!restarted) hideMessage()
  // A start from the cache takes a moment and needs no words
  const slow = setTimeout(() => run === starting && !state.browser && progress({ phase: 'start' }), 1500)
  const stuck = setTimeout(() => {
    if (run === starting && !state.browser)
      message(
        'Der Browser startet nicht',
        'Der Start dauert ungewöhnlich lange. Bei einer langsamen Verbindung kannst du weiter warten.',
        ['Neu starten', () => location.reload()],
        ['Weiter warten', hideMessage],
      )
  }, 90000)
  let browser
  try {
    transport = options.private
      ? new PrivateTransport(state.home, ticket)
      : new WispTransport({ url: '/wisp/', token: async () => (await ticket()).token })
    // Nobody needs the relay before there is a window
    if (parked) transport.preconnect = () => {}
    const able = options.private || (await canStore())
    saves = !options.private && able && (await claim(space(options.account)))
    if (parked && !saves) return send('gone')
    if (!saves && !options.private) notice(able ? second : forgetful)
    browser = await createBrowser({
      engineUrl: root.dataset.engine,
      transport,
      storage: saves ? { namespace: space(options.account) } : { persistent: false },
      keepSessionCookies: restarted,
      services: [audio(), media(), capture(), devices()],
      serviceWorker: { url: '/sw.js' },
      handlers: handlers(),
      permissions,
      errorPage,
      languages: options.languages,
      timeZone: options.timezone || undefined,
      colorScheme: dark ? 'dark' : 'light',
      onProgress: progress,
      ...(appleMobile && { engine: { env: { BL_JIT: '0' } } }),
    })
  } catch (error) {
    transport?.close()
    if (run === starting) failed(error)
    return
  } finally {
    clearTimeout(slow)
    clearTimeout(stuck)
  }
  $('boot').hidden = true
  hideMessage()
  state.browser = browser
  // It may have changed during the start
  browser.setColorScheme(dark ? 'dark' : 'light')
  try {
    localStorage.setItem('engine', root.dataset.engine)
  } catch {}
  performance.mark('engine')
  browser.on('new-view', ({ view, opener }) => tabs.adopt(view, opener))
  browser.on('download', ({ download }) => downloads.begin(download))
  browser.on('crash', ({ reason }) => ended(reason))
  browser.on('unresponsive', () => {
    clearTimeout(hang)
    // The engine ends a script that takes too long after 30 seconds. If not even that helps, it hangs itself.
    hang = setTimeout(() => state.browser === browser && !crashed && ended('Keine Antwort'), 60000)
    message(
      'Die Seite reagiert nicht',
      'Ein Skript hält den Browser auf. Ohne Eingriff wird es bald beendet.',
      [
        'Warten',
        () => {
          clearTimeout(hang)
          hideMessage()
          browser.keepWaiting()
        },
      ],
      ['Browser neu starten', () => restart()],
    )
  })
  browser.on('responsive', () => {
    clearTimeout(hang)
    if (!crashed) hideMessage()
  })
  browser.on('memory-pressure', ({ level }) => {
    if (parked) return send('gone')
    if (!tabs.discard() && level === 'critical')
      notice('Der Arbeitsspeicher ist fast voll. Schließe Tabs, sonst startet der Browser neu.')
  })
  browser.on('network', ({ connected }) => {
    clearTimeout(offline)
    if (connected) $('toast').dataset.offline && ($('toast').hidden = true)
    else
      offline = setTimeout(() => {
        notice('Keine Verbindung. Der Browser verbindet sich automatisch neu.')
        $('toast').dataset.offline = '1'
      }, 4000)
  })
  browser.on('warning', ({ code }) => {
    if (code === 'storage-locked') notice(second)
  })
  browser.addVisitedLinks(state.store.get('visits', []).map((v) => v.url))
  if (!safe) state.active?.wake()
  else {
    safe = false
    message(
      'Die Seite wurde angehalten',
      'Der Browser ist mehrmals abgestürzt. Lade die Seite nur, wenn du sie brauchst.',
      [
        'Seite laden',
        () => {
          hideMessage()
          state.active?.wake()
        },
      ],
    )
  }
  if (!options.private) void forget(space(options.account)).catch(() => {})
  // An engine without the saved data is of no use to the next window
  saves = browser.storage.persistent
  if (parked && !saves) send('gone')
}
let offline,
  hang,
  safe = false
function failed(error) {
  console.error(error)
  broken = true
  if (parked) return send('gone')
  if (error.code === 'already-running') return location.reload()
  const memory = error instanceof RangeError || /memory/i.test(error.message)
  message(
    memory ? 'Zu wenig freier Arbeitsspeicher' : 'Der Browser konnte nicht starten',
    memory
      ? 'Schließe andere Programme oder Browsertabs und versuche es erneut. Oft hilft ein neuer Tab.'
      : error.code === 'engine-load-failed'
        ? 'Die Browserdateien wurden nicht vollständig geladen. Prüfe die Internetverbindung.'
        : error instanceof Refusal
          ? error.message
          : 'Versuche es erneut. Bleibt der Fehler, lade BrowserOS neu.',
    ['Erneut versuchen', () => location.reload()],
    // Safari may keep the memory of ended engines as long as its process for this tab runs, also over a reload
    ...(memory
      ? [['In neuem Tab öffnen', () => window.open(root.dataset.parent, '_blank', 'noopener')]]
      : []),
  )
  $('boot').hidden = true
}
function ended(reason) {
  console.error(reason)
  if (parked) return send('gone')
  crashed = true
  tabs.save(true)
  clearTimeout(hang)
  const again = Date.now() - lastCrash < 180000
  lastCrash = Date.now()
  tabs.suspend()
  // The first time it starts again by itself
  if (!again)
    return void restart().then(
      () =>
        state.browser &&
        notice(
          'Der Browser wurde unerwartet beendet und neu gestartet. Eingaben auf den Seiten sind verloren.',
        ),
    )
  message(
    'Der Browser wurde wieder unerwartet beendet',
    'Wahrscheinlich verträgt er diese Seite auf diesem Gerät nicht. Deine Tabs bleiben erhalten.',
    ['Neu starten', () => restart(true)],
  )
}
async function restart(careful = false) {
  safe = careful
  const { browser } = state
  crashed = true
  clearTimeout(hang)
  state.browser = null
  tabs.suspend()
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  message('Der Browser startet neu …', '')
  await browser?.destroy().catch(console.warn)
  transport?.close()
  await start()
}
hooks.restart = () => {
  if (crashed) void restart()
}
function clearData() {
  openPanel('Browserdaten löschen', () => [
    element('p', {
      textContent:
        'Entfernt Cookies, Anmeldungen, Websitedaten, Verlauf, Berechtigungen und offene Tabs dieses Kontos auf diesem Gerät. Lesezeichen und Downloads bleiben erhalten.',
    }),
    element('button', {
      className: 'primary',
      textContent: 'Löschen',
      async onclick() {
        panel.close()
        message('Browserdaten werden gelöscht …', '')
        const { browser } = state
        state.browser = null
        for (const tab of [...state.tabs]) {
          tab.release()
          tab.element.remove()
        }
        state.tabs.length = state.closed.length = 0
        state.active = null
        await browser?.destroy().catch(console.warn)
        transport?.close()
        const engine = state.store.get('engine', 'bing')
        const done = await forget().catch(() => false)
        state.store.set('engine', engine)
        tabs.open()
        await start()
        notice(
          done
            ? 'Browserdaten gelöscht.'
            : 'Ein anderes Browserfenster verwendet die Daten noch. Schließe es zuerst.',
        )
      },
    }),
  ])
}

// Another window needs the data of the account, or the user signed out
letGo(
  () => parked && options && !options.private && space(options.account),
  () => !parked && state.browser && saves && space(options.account),
  () => {
    void state.browser?.destroy()
    send('gone')
  },
)
// The desktop
function theme(value, accent) {
  dark = value
  root.dataset.theme = dark ? 'dark' : 'light'
  if (accent) root.style.setProperty('--accent', accent)
  state.browser?.setColorScheme(dark ? 'dark' : 'light')
}
/** What does not need a window: the data of the account and the engine. */
on('start', async (data) => {
  if (options || window.liteUnsupported) return
  options = data
  parked = data.parked
  state.store = store(data.private ? '' : space(data.account))
  root.classList.toggle('private', !!data.private)
  downloads.setup({
    limit: data.maxFile,
    notice,
    changed() {
      $('files').hidden = !downloads.any()
      $('files').classList.toggle('on', !!downloads.running())
      $('files').style.setProperty('--share', downloads.share())
      if (panel?.title === 'Downloads') panel.draw()
    },
  })
  if (data.private)
    try {
      state.home = (await ticket()).url
    } catch (error) {
      return failed(error)
    }
  if (opening) enter()
  await start()
  if (data.warm && parked && state.browser) {
    const { warm } = await import('./warm.js')
    if (parked && state.browser) warming = warm(state.browser, pages)
  }
})
let opening
/** A window is there: a new one, or the next one for an engine that waited. */
on('open', (data) => {
  if (window.liteUnsupported) return
  opening = data
  if (options && (!options.private || state.home)) enter()
})
function enter() {
  const data = opening,
    // Typed before this script ran
    text = field.value
  opening = undefined
  parked = false
  warming?.stop()
  warming = undefined
  // Back to the one of the class
  if (transport && !options.private) {
    delete transport.preconnect
    transport.preconnect()
  }
  bookmarks = data.bookmarks
  state.visible = data.visible
  state.focused = data.focused
  state.taken = data.taken
  theme(data.dark, data.accent)
  state.window = data.window
  state.store.drop?.('tabs:', data.windows)
  if (options.private || !tabs.restore(data.first)) state.tabs.length || tabs.open()
  if (early) state.active.start ? state.active.load(early) : tabs.open(early)
  early = ''
  if (text && state.active.start) {
    // The desktop had the keyboard before the field
    field.value = ''
    type(data.keys)
    field.value += text
    field.dataset.edited = '1'
    settle()
  } else settle(data.keys)
  told = -1
  steps()
  performance.mark('open')
}
/** The window closed. Its pages end like with a browser, the engine stays for the next window. */
on('park', () => {
  tabs.save(true)
  parked = true
  waiting.settled = false
  clearTimeout(hang)
  if (crashed || broken || !saves) return send('gone')
  // Real pages warm the engine better than the warm-up
  if (performance.getEntriesByName('paint').length > 2) void import('./warm.js').then((m) => m.warmed())
  while (closeNewest());
  panel?.close()
  endFind()
  hideMessage()
  $('toast').hidden = true
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  downloads.clear()
  tabs.clear()
  field.value = ''
})
// The desktop is in use: the warm-up stops until it is quiet again
on('quiet', ({ value }) => warming?.pause(!value))
on('theme', ({ dark, accent }) => theme(dark, accent))
on('visible', ({ value }) => {
  state.visible = value
  state.active?.show(true)
  if (!value) {
    tabs.save(true)
    closeNewest()
  }
})
// Only the window in front takes the keyboard
on('focused', ({ value, taken }) => {
  state.focused = value
  state.taken = taken
  if (value && (!document.hasFocus() || nowhere())) focusPage()
  mark()
})
on('bookmarks', ({ list }) => {
  bookmarks = list
  tiles()
  update(state.active)
})
// The desktop sees no click in here, only that it loses the focus. Another window may take it back in that moment.
addEventListener('pointerdown', () => (state.focused && document.hasFocus()) || send('focus'), true)
addEventListener('focus', () => {
  if (state.active) {
    waiting.settled = false
    clearTimeout(handover)
    // The desktop answers at once, unless it is busy
    handover = setTimeout(() => settle(), 1000)
  }
  send('focus')
  if (nowhere()) focusPage()
})
addEventListener('pagehide', () => {
  if (!crashed && options) tabs.save(true)
  void state.browser?.destroy()
  transport?.close()
})
// After sleep the relay's connections are often dead without saying so. This event makes the transport ask
// them, otherwise the next page waits a quarter of a minute.
let beat = Date.now()
setInterval(() => {
  if (Date.now() - beat > 90000) dispatchEvent(new Event('online'))
  beat = Date.now()
}, 5000)
// A dialog of a page that is not in front waits until it is
new MutationObserver((records) => {
  for (const node of records.flatMap((r) => [...r.addedNodes]))
    if (node.matches?.('.bl-page-dialog, .bl-permission-prompt, .bl-login-prompt'))
      node.hidden = node.dataset.blView !== String(state.active?.view?.id)
}).observe(pages, { childList: true })
window.liteReady = true
$('boot').hidden = true
if (window.liteSubmitted) field.form.requestSubmit()
if (!window.liteUnsupported) send('ready')
