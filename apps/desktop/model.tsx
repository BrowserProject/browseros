import {
  createContext,
  memo,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type {
  Settings,
  State,
  Item,
  Action,
  Result,
  Launch,
  Release,
} from '../../packages/contracts/index.ts'
import type { Box } from '../../packages/contracts/index.ts'
import type { Process } from '../../packages/core/index.ts'
import type { Draft } from './drafts.ts'
import { Icon } from '../../packages/ui/icons.tsx'
export const apps: Record<string, [string, number, number]> = {
  explorer: ['Explorer', 914, 566],
  store: ['App Store', 930, 630],
  editor: ['Editor', 760, 515],
  tasks: ['Task-Manager', 810, 480],
  settings: ['Einstellungen', 938, 630],
  calc: ['Rechner', 336, 488],
  viewer: ['Fotos', 788, 520],
  terminal: ['Terminal', 692, 460],
  player: ['Medienplayer', 720, 490],
  browser: ['Browser Lite', 1050, 680],
  private: ['Private Dienste', 666, 420],
  space: ['Arbeitsbereiche', 620, 465],
  capture: ['Aufnahme', 640, 460],
  archive: ['ZIP-Archiv', 650, 440],
}
export const labels: Record<string, string> = {
  pc: 'Dieser PC',
  trash: 'Papierkorb',
  ...Object.fromEntries(Object.entries(apps).map(([k, v]) => [k, v[0]])),
}
export const optional = ['private', 'browser']
export function installed(s: State) {
  return s.catalog.filter((r) => r.status === 'approved' && s.installed[r.manifest.id] === r.hash)
}
export const allApps = (s: State) => [
  ...Object.keys(apps).filter((id) => !optional.includes(id) || s.installed[id]),
  ...installed(s).map((r) => r.manifest.id),
]
export const label = (s: State, id: string) =>
  labels[id] || s.catalog.find((r) => r.manifest.id === id)?.manifest.name || id
export type Menu = (null | [string, () => unknown, ReactNode?])[]
export type Dialog = {
  title: string
  message?: string
  input?: string
  choices?: [string, string][]
  ok?: string
  danger?: boolean
}
export type OS = {
  state: State
  processes: Process[]
  workspace: number
  switchTo: (n: number) => void
  busy: number
  online: boolean
  launch: (l: Launch | string) => void
  open: (i: Item, app?: string) => void
  patch: (pid: string, data: Partial<Process>) => void
  focus: (pid: string) => void
  close: (pid: string, force?: boolean) => Promise<void>
  menu: (
    e: { clientX: number; clientY: number; preventDefault: () => void; stopPropagation: () => void },
    items: Menu,
  ) => void
  ask: (d: Dialog) => Promise<string | null>
  /** `minor` is what the setting for muted notifications hides. */
  notify: (s: string, minor?: boolean) => void
  refresh: () => Promise<void>
  /** `replaces`: key of an older version of the same document that waits for the connection. */
  act: (c: Action, b?: Blob, o?: { replaces?: string }) => Promise<Result>
  set: (s: Partial<Settings>) => Promise<Result>
  logout: (lock?: boolean) => void
  clip?: { ids: string[]; cut: boolean }
  copy: (ids: string[], cut: boolean) => void
  paste: (folder: string) => Promise<void>
  files: (op: string, items: Item[], parent?: string) => Promise<void>
  /** Puts files into a folder, the trash or the favorites, as a drop does. */
  place: (ids: string[], parent: string) => Promise<void>
  newItem: (parent: string, folder: boolean) => Promise<string | undefined>
  /** Asks for files without a `drop`. Progress stands next to the notifications where `show` does not take it. */
  upload: (
    parent: string,
    drop?: Dropped,
    show?: (work: string, stop?: () => void) => boolean,
  ) => Promise<void>
  fileMenu: (items: Item[], parent: string) => Menu
  /** Reports unsaved text after every change. `read` is called later, not for every key. */
  keep: (pid: string, read: () => Pick<Draft, 'text' | 'rest'> | undefined) => void
  /** The unsaved text of a window from before a reload or restart. */
  draft: (pid: string) => Promise<Draft | undefined>
  /** Stops keeping unsaved text, and forgets it when the account leaves this browser. */
  end: (forget: boolean) => Promise<void>
}
export type Dropped = { files?: File[]; folders?: string[] }
export type Question = Dialog & { id: number; done: (s: string | null) => void }
/** Everything the shell itself needs on top of the API for apps. */
export type Desk = OS & {
  panel: string
  toast: string
  /** The toast shows although notifications are muted. */
  alarm: boolean
  /** Progress of something that takes a while. */
  work: string
  /** Ends that. */
  stop?: () => void
  logs: string[]
  /** The server has a newer version of the desktop. */
  update: boolean
  menus?: { id: number; x: number; y: number; items: Menu; from: Element | null }
  questions: Question[]
  preview?: Box
  /** The session has ended while windows held unsaved text. */
  expired: boolean
  zoom: number
  show: (panel: string) => void
  list: (change: (l: Process[]) => Process[]) => void
  put: (d: Partial<Desk>) => void
  apply: (next: State) => void
  watch: (f: () => void) => () => void
}
export const Context = createContext<Desk>(null!)
type Key = keyof Desk
// The getters are the same for every component: hundreds of them are made at the start
const views = new WeakMap<Desk, object>()
/**
 * A live view of the desktop. Reading a field while rendering subscribes the component to that field only, so
 * a component that never reads `processes` does not render when a window moves. Handlers always see the
 * current value and do not subscribe.
 */
function watcher(desk: Desk) {
  const seen = new Map<Key, unknown>()
  let version = 0
  let base = views.get(desk)
  if (!base) {
    base = {}
    for (const key of Object.keys(desk) as Key[])
      Object.defineProperty(base, key, {
        get(this: { seen?: Map<Key, unknown> }) {
          this.seen?.set(key, desk[key])
          return desk[key]
        },
      })
    views.set(desk, base)
  }
  // `seen` is there while rendering
  const view: { seen?: Map<Key, unknown> } = Object.create(base)
  return {
    os: view as Desk,
    render: (on: boolean) => {
      view.seen = on ? seen : undefined
    },
    version() {
      let changed = false
      for (const [key, value] of seen)
        if (desk[key] !== value) {
          seen.set(key, desk[key])
          changed = true
        }
      if (changed) version++
      return version
    },
  }
}
export function useDesk(): Desk {
  const desk = useContext(Context)
  const [view] = useState(() => watcher(desk))
  useSyncExternalStore(desk.watch, view.version)
  view.render(true)
  useLayoutEffect(() => view.render(false))
  return view.os
}
export const useOS = (): OS => useDesk()
/** Phones: windows fill the work area. Keep in step with the same query in style.css. */
export const compact = '(max-width: 600px), (max-height: 500px) and (pointer: coarse)'
export const matches = (query: string) => matchMedia(query).matches
export function useMedia(query: string) {
  return useSyncExternalStore(
    (f) => {
      const m = matchMedia(query)
      m.addEventListener?.('change', f)
      return () => m.removeEventListener?.('change', f)
    },
    () => matches(query),
  )
}
export const editable = (t: EventTarget | null) =>
  t instanceof HTMLElement && !!t.closest('input,textarea,select,[contenteditable]')
export type Press = Pick<KeyboardEvent, 'key' | 'code' | 'keyCode' | 'shiftKey'>
const isText = (e: KeyboardEvent) =>
  !e.ctrlKey &&
  !e.altKey &&
  !e.metaKey &&
  !e.isComposing &&
  // Autofill and some keyboards send events without a key
  (e.key?.length === 1 || ['Enter', 'Backspace'].includes(e.key))
/** Text typed into a window whose app has nothing yet that could take it. Returns the function that ends it. */
export function catchKeys(inside: () => Element | null | undefined, take: (key: Press) => void) {
  const keys = (e: KeyboardEvent) => {
    const at = document.activeElement,
      el = inside()
    if (!el || !isText(e) || (at !== document.body && at !== el && at !== el.closest('.window'))) return
    e.preventDefault()
    const { key, code, keyCode, shiftKey } = e
    take({ key, code, keyCode, shiftKey })
  }
  window.addEventListener('keydown', keys)
  return () => window.removeEventListener('keydown', keys)
}
/** What was typed into a window while its app was still loading. */
export const typed = new Map<string, Press[]>()
/** Size of the area for windows, in the units of the scaled desktop. */
export function area() {
  const work = document.querySelector('.work')
  return {
    w: work?.clientWidth || document.documentElement.clientWidth,
    h: work?.clientHeight || document.documentElement.clientHeight - 52,
  }
}
export const AppIcon = memo(function AppIcon({
  id,
  size,
  release,
}: {
  id: string
  size?: number
  release?: Release
}) {
  const { state } = useOS()
  const r = release || installed(state).find((x) => x.manifest.id === id)
  return (
    <Icon
      id={id}
      size={size}
      src={
        r && r.status === 'approved' ? state.config.apps + '/' + r.hash + '/' + r.manifest.icon : undefined
      }
    />
  )
})
export { FileIcon } from '../system/fileicon.tsx'
/** `p` changes with every field except the position and size of the window. */
export type Props = { p: Process }
export function chooseFile(accept = '', multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const el = document.createElement('input')
    el.type = 'file'
    el.multiple = multiple
    el.accept = accept
    el.onchange = () => resolve(Array.from(el.files || []))
    el.oncancel = () => resolve([])
    el.click()
  })
}
export function download(url: string, name: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
}
export const wallpapers: Record<string, string> = {
  bloom: 'var(--bloom)',
  dusk: 'linear-gradient(140deg,#552890,#dd508c 55%,#ffa658)',
  night: 'radial-gradient(ellipse at 70% 80%,#16628b,#112657 60%,#080b21)',
  mint: 'linear-gradient(120deg,#0a546d,#44caa9,#e9efc2)',
  slate: '#243650',
}
