import { displayURL, typedAddress, typedKind } from './lib/index.js'
import { $, element, icon } from './icons.js'
export const engines = {
  bing: ['Bing', 'https://www.bing.com/search?q='],
  google: ['Google', 'https://www.google.com/search?q='],
  duckduckgo: ['DuckDuckGo', 'https://duckduckgo.com/html/?q='],
  startpage: ['Startpage', 'https://www.startpage.com/do/search?q='],
  ecosia: ['Ecosia', 'https://www.ecosia.org/search?q='],
}
export const searchURL = (engine, text) => (engines[engine] || engines.bing)[1] + encodeURIComponent(text)
/** The address for what was typed: an address with or without scheme, everything else is a search. */
export function resolve(text, engine) {
  const value = text.trim()
  if (!value) return ''
  // The private browser reaches one host and has nothing to search with
  if (!engine) return typedAddress(value)
  if (/^(https?|view-source|data|blob|about):/i.test(value))
    return typedAddress(value) || searchURL(engine, value)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return searchURL(engine, value)
  return typedKind(value) === 'address' ? typedAddress(value) : searchURL(engine, value)
}
/** Bookmarks and visited pages that fit the text, the best first. */
export function matches(text, bookmarks, visits) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const found = new Map()
  const all = [
    ...visits.map((v) => ({ ...v, mark: bookmarks.includes(v.url) })),
    ...bookmarks.map((url) => ({ url, title: '', mark: true })),
  ]
  for (const v of all) {
    const address = v.url.replace(/^https?:\/\/(www\.)?/, '').toLowerCase(),
      whole = address + ' ' + (v.title || '').toLowerCase()
    if (!found.has(v.url) && words.every((w) => whole.includes(w)))
      found.set(v.url, { ...v, score: (address.startsWith(words[0]) ? 2 : 0) + (v.mark ? 1 : 0) })
  }
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, 6)
}
/** Connects the address field. `api`: engine(), bookmarks(), visits(), go(url), leave(), typing(url), show(). */
export function addressBar(api) {
  const field = $('address'),
    list = $('suggestions'),
    form = field.form
  let rows = [],
    chosen = -1,
    typed = ''
  function close() {
    rows = []
    chosen = -1
    list.hidden = true
    field.setAttribute('aria-expanded', 'false')
    field.removeAttribute('aria-activedescendant')
  }
  function choose(n) {
    chosen = n
    ;[...list.children].forEach((el, i) => el.setAttribute('aria-selected', String(i === n)))
    if (n >= 0) field.setAttribute('aria-activedescendant', 'suggestion' + n)
    field.value = n < 0 ? typed : displayURL(rows[n].url)
  }
  function open() {
    typed = field.value
    rows = matches(typed, api.bookmarks(), api.visits())
    // node.js or intranet/wiki: Enter searches, the address is one key away
    if (typedKind(typed) === 'maybe') rows.unshift({ url: typedAddress(typed), title: 'Adresse öffnen' })
    chosen = -1
    list.replaceChildren(
      ...rows.map((row, i) => {
        const el = element(
          'div',
          { id: 'suggestion' + i, role: 'option' },
          icon(row.mark ? 'star' : 'globe'),
          element('b', { textContent: row.title || displayURL(row.url) }),
          element('span', { textContent: displayURL(row.url) }),
        )
        // Before the field loses the focus
        el.onpointerdown = (e) => e.preventDefault()
        el.onclick = () => go(row.url)
        return el
      }),
    )
    list.hidden = !rows.length
    field.setAttribute('aria-expanded', String(!!rows.length))
    if (typedKind(typed) === 'address') api.typing(typedAddress(typed))
  }
  function go(url) {
    close()
    field.dataset.edited = ''
    field.blur()
    if (url) api.go(url)
  }
  // From the first focus until somebody types or moves the caret the whole address stays selected. A touch puts
  // the caret somewhere, in some browsers long after the click.
  let whole = false,
    touch = false
  const select = () => {
    const { selectionStart: from, selectionEnd: to, value } = field
    if (whole && value && from === to && document.activeElement === field) field.select()
  }
  // The keyboard of a phone may move the caret between the tap and the first letter without telling anybody
  const begin = () => {
    select()
    whole = false
  }
  document.addEventListener('selectionchange', () => touch && select())
  field.addEventListener('click', () => setTimeout(select))
  field.addEventListener('pointerdown', (e) => {
    touch = e.pointerType !== 'mouse'
    if (document.activeElement === field) whole = false
  })
  field.addEventListener('beforeinput', begin)
  field.addEventListener('compositionstart', begin)
  field.addEventListener('input', (e) => {
    whole = false
    field.dataset.edited = '1'
    if (!e.isComposing) open()
  })
  field.addEventListener('compositionend', open)
  field.addEventListener('focus', () => {
    api.show()
    // Back in the window in the middle of an address
    if (field.dataset.edited) return
    whole = true
    field.select()
    setTimeout(select)
  })
  field.addEventListener('blur', () => {
    close()
    whole = false
    // A half typed address stays, also while another window is in front
    if (!field.value) field.dataset.edited = ''
    api.show()
  })
  field.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) whole = false
    if (['ArrowDown', 'ArrowUp'].includes(e.key) && rows.length) {
      e.preventDefault()
      const n = chosen + (e.key === 'ArrowDown' ? 1 : -1)
      choose(n >= rows.length ? -1 : n < -1 ? rows.length - 1 : n)
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (!list.hidden) return close()
      field.dataset.edited = ''
      api.leave()
    }
  })
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    go(chosen >= 0 ? rows[chosen].url : resolve(field.value, api.engine()))
  })
}
