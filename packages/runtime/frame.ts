import { z } from 'zod'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { matches, useOS } from '../../apps/desktop/model.tsx'
import type { Process } from '../core/index.ts'
/**
 * Gives the keyboard to the page in a frame, which cannot take it itself in Safari. Not while somebody writes in the
 * desktop, for example in the search of the start menu, and not on a phone, where it would bring up the keyboard.
 */
export function lend(el: HTMLElement | null, always = false) {
  if (el && el !== document.activeElement && !taken(el) && (always || !matches('(pointer: coarse)')))
    el.focus({ preventScroll: true })
}
/** Somebody uses the keyboard in the desktop, outside of the window with this frame. */
export function taken(el: HTMLElement | null) {
  const at = document.activeElement
  return (
    !!document.querySelector('dialog[open]') ||
    !(at === document.body || at === el || at === el?.closest('.window'))
  )
}
const press = z.object({
  key: z.string().max(20),
  code: z.string().max(20),
  ctrlKey: z.boolean(),
  altKey: z.boolean(),
  shiftKey: z.boolean(),
})
/** A shortcut of the desktop that was pressed in a frame. Others are of no use to a page that makes them up. */
export function pass(data: unknown) {
  const { ctrlKey, ...key } = press.parse(data)
  if (ctrlKey || key.altKey)
    window.dispatchEvent(new KeyboardEvent('keydown', { ...key, ctrlKey, cancelable: true }))
}
/** What a window with a foreign page has to know about the desktop, and the other way round. */
export function useFrame(p: Process, frame: RefObject<HTMLIFrameElement | null>) {
  const os = useOS(),
    { theme } = os.state.settings
  const live = useRef(os)
  live.current = os
  const visible = !p.min && p.workspace === os.workspace
  const focused =
    visible && os.processes.filter((t) => t.workspace === os.workspace && !t.min).at(-1)?.pid === p.pid
  const [system, change] = useState(() => matchMedia('(prefers-color-scheme:dark)').matches)
  const [covered, cover] = useState(0)
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme:dark)')
    const update = () => change(query.matches)
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [])
  // The page in the frame gets the events of a click, the desktop only loses the focus
  useEffect(() => {
    const blur = () =>
      setTimeout(() => {
        if (frame.current && document.activeElement === frame.current) live.current.focus(p.pid)
      })
    window.addEventListener('blur', blur)
    return () => window.removeEventListener('blur', blur)
  }, [p.pid])
  // A keyboard on the screen covers the lower part of the window
  useEffect(() => {
    const view = window.visualViewport
    if (!view || !focused) return cover(0)
    const measure = () => {
      const box = frame.current?.getBoundingClientRect()
      const zoom = Number(document.documentElement.style.zoom) || 1
      const hidden = box ? box.bottom - view.offsetTop - view.height : 0
      const keyboard = Math.abs(view.scale - 1) < 0.01 && innerHeight - view.height > 100
      cover((old) => (keyboard ? Math.max(0, Math.round(old + hidden / zoom)) : 0))
    }
    // The desktop may make room itself, what is left then counts
    let timer = 0
    const later = () => {
      clearTimeout(timer)
      timer = window.setTimeout(measure, 120)
    }
    view.addEventListener('resize', later)
    return () => {
      clearTimeout(timer)
      view.removeEventListener('resize', later)
    }
  }, [focused])
  return {
    live,
    visible,
    focused,
    dark: theme === 'dark' || (theme === 'auto' && system),
    style: covered ? { height: `calc(100% - ${covered}px)` } : undefined,
  }
}
