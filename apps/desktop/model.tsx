import { createContext, useContext, type ReactNode } from 'react'
import type {
  Settings,
  State,
  Item,
  Action,
  Result,
  Launch,
  Release,
} from '../../packages/contracts/index.ts'
import type { Process } from '../../packages/core/index.ts'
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
  notify: (s: string) => void
  refresh: () => Promise<void>
  act: (c: Action, b?: Blob) => Promise<Result>
  set: (s: Partial<Settings>) => Promise<Result>
  logout: (lock?: boolean) => void
  clip?: { ids: string[]; cut: boolean }
  copy: (ids: string[], cut: boolean) => void
  paste: (folder: string) => Promise<void>
  files: (op: string, items: Item[], parent?: string) => Promise<void>
  newItem: (parent: string, folder: boolean) => Promise<void>
  upload: (parent: string, files?: File[]) => Promise<void>
  fileMenu: (items: Item[], parent: string) => Menu
}
export const Context = createContext<OS>(null!)
export const useOS = () => useContext(Context)
export function AppIcon({ id, size, release }: { id: string; size?: number; release?: Release }) {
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
}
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
  bloom: 'url(/bloom.webp)',
  dusk: 'linear-gradient(140deg,#552890,#dd508c 55%,#ffa658)',
  night: 'radial-gradient(ellipse at 70% 80%,#16628b,#112657 60%,#080b21)',
  mint: 'linear-gradient(120deg,#0a546d,#44caa9,#e9efc2)',
  slate: '#243650',
}
