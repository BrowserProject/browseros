const paths = {
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  back: 'M19 12H5M12 5l-7 7 7 7',
  forward: 'M5 12h14M12 5l7 7-7 7',
  reload: 'M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M20 20l-4-4',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  warning: 'M12 4L2.5 20h19zM12 10v4M12 17v.5',
  star: 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z',
  popup: 'M4 5h16v14H4zM4 9h16M9 12l6 5M15 12l-6 5',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  menu: 'M12 5v.1M12 12v.1M12 19v.1',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  sound: 'M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 0 1 0 6',
  muted: 'M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6',
  record: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8',
}
const ns = 'http://www.w3.org/2000/svg'
export function icon(name) {
  const svg = document.createElementNS(ns, 'svg'),
    path = document.createElementNS(ns, 'path')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  path.setAttribute('d', paths[name])
  svg.append(path)
  return svg
}
export function setIcon(button, name) {
  if (button.dataset.shown === name) return
  button.dataset.shown = name
  button.replaceChildren(icon(name))
}
/** element('button', { className, onclick }, child, …) */
export function element(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props)
  if (tag === 'button' && !props.type) el.type = 'button'
  if (props.title) el.setAttribute('aria-label', props.title)
  el.append(...children)
  return el
}
export const $ = (id) => document.getElementById(id)
