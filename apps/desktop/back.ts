import { useEffect, useLayoutEffect } from 'react'
import { matches, type Desk } from './model.tsx'
/**
 * The back button and gesture of phones and tablets. The desktop puts one entry into the history of the tab for
 * every step that back can do, plus one for the warning. Each back takes one entry away and does one step. On the
 * plain desktop it says so and goes down to the entry the page came with: the next back leaves, and that one is
 * the browser's own. Nothing here can keep anybody from leaving.
 *
 * Entries are only added while the browser counts an action of the user. Others it skips on the way back.
 */
const mark = 'steps',
  most = 20
const height = () => Number(history.state?.[mark]) || 0
/** What back can do in a window, by its pid. */
const windows = new Map<string, { steps: number; go: () => void }>()
let changed = () => {}
/** Says how often back can do something in this window, and what. */
export function useBack(pid: string, steps: number, go: () => void) {
  useLayoutEffect(() => {
    windows.set(pid, { steps, go })
    changed()
  })
  useEffect(() => () => void windows.delete(pid), [pid])
}
/** Goes down to the entry the page came with. */
export function settle() {
  const n = height(),
    { navigation } = window as { navigation?: Navigation },
    // By name: frames have entries of their own in between, which a number of steps would count
    first = navigation?.entries()[(navigation.currentEntry?.index ?? 0) - n]
  if (!n) return false
  if (first) navigation?.traverseTo(first.key).finished?.catch(() => {})
  else history.go(-n)
  return true
}
export function followBack(os: Desk) {
  if (!matches('(pointer: coarse)')) return () => {}
  let at = height(),
    // A move of our own is under way
    own = false,
    // The next back leaves, until somebody uses the desktop again
    leaving = false,
    timer = 0
  const open = () => os.processes.filter((p) => !p.min && p.workspace === os.workspace)
  const steps = () =>
    (os.menus ? 1 : 0) +
    os.questions.length +
    (os.panel ? 1 : 0) +
    open().reduce((n, p) => n + 1 + (windows.get(p.pid)?.steps || 0), 0) +
    1
  function fill() {
    if (leaving || own || navigator.userActivation?.isActive === false) return
    for (const want = Math.min(most, steps()); at < want;) history.pushState({ [mark]: ++at }, '')
  }
  /** One step back. False on the plain desktop. */
  function step() {
    if (os.expired) return false
    if (os.menus) os.put({ menus: undefined })
    else if (os.questions.length) os.questions[0].done(null)
    else if (os.panel) os.show('')
    else {
      const p = open().at(-1),
        app = p && windows.get(p.pid)
      if (!p) return false
      if (app?.steps) app.go()
      else os.patch(p.pid, { min: true })
    }
    return true
  }
  const pop = () => {
    const back = height() < at
    at = height()
    if (own) own = false
    else if (back && !step()) {
      leaving = true
      const toast = 'Zum Verlassen erneut zurück'
      os.put({ toast, alarm: true })
      clearTimeout(timer)
      timer = window.setTimeout(() => os.toast === toast && os.put({ toast: '' }), 3800)
      own = settle()
    }
  }
  // After the handlers of the desktop, which may have opened something
  const used = () => {
    leaving = false
    setTimeout(fill)
  }
  const events = ['pointerup', 'click', 'keydown']
  for (const type of events) window.addEventListener(type, used, true)
  window.addEventListener('popstate', pop)
  changed = fill
  const stop = os.watch(fill)
  return () => {
    stop()
    changed = () => {}
    clearTimeout(timer)
    for (const type of events) window.removeEventListener(type, used, true)
    window.removeEventListener('popstate', pop)
  }
}
