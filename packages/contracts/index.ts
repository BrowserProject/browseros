export type Manifest = {
  manifestVersion: 1
  id: string
  name: string
  version: string
  api: { major: 1; minMinor: number }
  entry: string
  icon: string
  instances?: 'single' | 'multiple'
  window?: { width?: number; height?: number; resizable?: boolean }
  permissions: string[]
  fileTypes?: string[]
}
export type Release = {
  manifest: Manifest
  hash: string
  publisher: string
  author: string
  description: string
  status: 'pending' | 'approved' | 'blocked' | 'rejected'
  reason: string
  reports: string[]
  at: number
  signature?: string
  reviewer?: string
}
export type Version = { hash: string; size: number; time: number; rev: number }
export type Item = Version & {
  id: string
  name: string
  parent: string
  folder: boolean
  trash?: boolean
  history: Version[]
  favorite?: boolean
}
export type Box = { x: number; y: number; w: number; h: number }
export type Launch = { app: string; file?: string; folder?: string; service?: string }
export type Layout = Launch & Box & { max?: boolean }
export type Space = { name: string; windows: Layout[] }
export type Settings = {
  theme: 'light' | 'dark' | 'auto'
  accent: string
  wallpaper: string
  left: boolean
  icons: boolean
  reduced: boolean
  contrast: boolean
  locale: string
  timezone: string
  pins: string[]
  shortcuts: string[]
  defaults: Record<string, string>
  spaces: Space[]
  positions: Record<string, [number, number]>
  recent: string[]
  bookmarks: string[]
  mute: boolean
  volume: number
  scale: number
  view: 'grid' | 'list'
  restore: boolean
}
export const defaults: Settings = {
  theme: 'light',
  accent: '#0967ce',
  wallpaper: 'bloom',
  left: false,
  icons: true,
  reduced: false,
  contrast: false,
  locale: 'de-DE',
  timezone: '',
  pins: ['explorer', 'store', 'editor', 'settings', 'tasks'],
  shortcuts: ['explorer', 'trash', 'store', 'settings'],
  defaults: {},
  spaces: [],
  positions: {},
  recent: [],
  bookmarks: [],
  mute: false,
  volume: 80,
  scale: 100,
  view: 'grid',
  restore: true,
}
export type Account = {
  id: string
  name: string
  guest: boolean
  rev: number
  items: Item[]
  settings: Settings
  installed: Record<string, string>
  storage: Record<string, Record<string, string>>
}
export type Session = { id: string; label: string; expires: number; current: boolean }
export type State = Account & {
  review: boolean
  catalog: Release[]
  sessions: Session[]
  quota: number
  services: string[]
  config: Config
}
export type Config = {
  mode: 'hosted' | 'self' | 'dev'
  registration: boolean
  oidc: boolean
  apps: string
  browser: string
  privateBrowser: string
  engine: boolean
}
export type Action = { type: string; [k: string]: unknown }
export type Result = { id?: string; conflict?: boolean; rev?: number }
export const builtins = ['browser', 'private']
export const notesId = 'org.browserproject.notes'
export const maxFile = 16 * 1024 * 1024
export const folderNames: Record<string, string> = {
  home: 'Dieser PC',
  desktop: 'Desktop',
  documents: 'Dokumente',
  downloads: 'Downloads',
  pictures: 'Bilder',
  music: 'Musik',
  videos: 'Videos',
  trash: 'Papierkorb',
  favorites: 'Favoriten',
}
export const systemFolders = Object.keys(folderNames).filter(
  (k) => !['home', 'trash', 'favorites'].includes(k),
)
