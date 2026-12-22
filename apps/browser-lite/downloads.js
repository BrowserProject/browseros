import { element, icon } from './icons.js'
import { ask, send } from './host.js'
import { state, tabOf, close } from './tabs.js'
const list = []
let limit = 0,
  changed = () => {},
  notice = () => {}
export const running = () => list.filter((d) => d.state === 'Wird geladen').length
export const share = () => {
  const active = list.filter((d) => d.state === 'Wird geladen' && d.size)
  const size = active.reduce((n, d) => n + d.size, 0)
  return size ? active.reduce((n, d) => n + d.received, 0) / size : 0
}
export const any = () => !!list.length
export function setup(options) {
  ;({ limit, changed, notice } = options)
}
/** The window is gone: what still loads ends. */
export function clear() {
  for (const d of list.splice(0)) d.cancel?.()
  changed()
}
const mb = (n) =>
  n < 1048576 ? Math.ceil(n / 1024) + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB'
/** Puts a file into the downloads folder of BrowserOS. */
export async function store(item, blob) {
  item.state = 'Wird gespeichert'
  changed()
  try {
    const { id } = await ask('download', { name: item.name, blob }, 0)
    item.state = 'In Downloads gespeichert'
    item.open = () => send('open', { file: id })
    notice(item.name + ' ist in Downloads.', ['Öffnen', item.open])
  } catch (e) {
    if (e.message.startsWith('Lokal vorgemerkt')) {
      item.state = 'Wird bei Verbindung gespeichert'
      return changed()
    }
    // Without room or connection the file is not lost
    item.state = 'Nicht gespeichert: ' + e.message
    item.retry = () => store(item, blob)
    notice(item.name + ' konnte nicht gespeichert werden.', ['Erneut', item.retry])
  }
  changed()
}
export function saved(name, blob) {
  const item = { name, size: blob.size, received: blob.size, state: '' }
  list.unshift(item)
  return store(item, blob)
}
export function begin(download) {
  const item = {
    name: download.filename || 'Download',
    size: download.size,
    received: 0,
    state: 'Wird geladen',
    cancel: () => download.cancel(),
  }
  const tab = download.view && tabOf(download.view)
  // A tab that was only opened for the file
  if (tab && !tab.history?.entries.some((e) => e.url && e.url !== 'about:blank')) {
    if (state.tabs.length > 1) void close(tab)
    else {
      tab.start = true
      tab.draw()
    }
  }
  list.unshift(item)
  let direct = false
  const check = () => {
    item.received = download.received
    item.size = download.size
    // BrowserOS keeps files up to this size, larger ones stream to the device
    if (!direct && Math.max(download.received, download.size) > limit) {
      direct = true
      item.device = true
      download.save()
      notice(item.name + ' ist zu groß für BrowserOS und wird auf diesem Gerät gespeichert.')
    }
    changed()
  }
  download.on('progress', check)
  download.on('error', () => {
    item.cancel = null
    item.state = download.error === 'Cancelled' ? 'Abgebrochen' : 'Fehlgeschlagen'
    if (download.error !== 'Cancelled') notice(item.name + ' konnte nicht geladen werden.')
    changed()
  })
  download.on('done', () => {
    item.cancel = null
    item.received = item.size = download.size
    if (direct || !download.blob) {
      item.state = 'Auf diesem Gerät gespeichert'
      changed()
    } else void store(item, download.blob)
  })
  check()
}
export function view() {
  if (!list.length) return [element('p', { textContent: 'Noch keine Downloads in diesem Fenster.' })]
  return list.map((d) => {
    const loading = d.state === 'Wird geladen'
    const row = element(
      'div',
      { className: 'row' },
      icon('download'),
      element(
        'div',
        {},
        element('b', { textContent: d.name }),
        element('small', {
          textContent: loading
            ? mb(d.received) + (d.size ? ' von ' + mb(d.size) : '') + (d.device ? ' · auf dieses Gerät' : '')
            : d.state + (d.size ? ' · ' + mb(d.size) : ''),
        }),
      ),
    )
    if (loading) {
      const bar = element('progress', { max: 1 })
      if (d.size) bar.value = d.received / d.size
      row.children[1].append(bar)
      row.append(element('button', { title: 'Abbrechen', onclick: d.cancel }, icon('close')))
    }
    if (d.open) row.append(element('button', { onclick: d.open }, 'Öffnen'))
    else if (d.retry && d.state.startsWith('Nicht'))
      row.append(element('button', { onclick: d.retry }, 'Erneut'))
    return row
  })
}
