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
/** `hash` names the content in the object store. Devices get its first 16 digits, and none of old versions. */
export type Version = { hash?: string; size: number; time: number; rev: number }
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
/**
 * `revision` changes with everything the state contains, `rev` only with the account. Within one `epoch` (a run
 * of the server) `rev` only grows; after a restored backup it may be lower.
 */
export type State = Account & {
  revision?: string
  epoch?: string
  review: boolean
  catalog: Release[]
  sessions: Session[]
  quota: number
  services: string[]
  config: Config
}
/** Entries of `items` and `storage` that changed, instead of the whole lists. */
export type Changes = {
  items?: { set: Item[]; drop: string[] }
  storage?: { set: Account['storage']; drop: string[] }
}
export type Config = {
  mode: 'hosted' | 'self' | 'dev'
  registration: boolean
  oidc: boolean
  apps: string
  browser: string
  privateBrowser: string
  engine: boolean
  /** Address of the script of the desktop that the server has now. A tab with another one is out of date. */
  version?: string
}
export type Action = { type: string; [k: string]: unknown }
/** `done` is the number of files an action with `ids` was applied to. */
export type Result = { id?: string; conflict?: boolean; rev?: number; done?: number }
export const builtins = ['browser', 'private']
export const notesId = 'org.browserproject.notes'
/** What the server answers (409) when the tab still shows another account than the one that is signed in. */
export const switched = 'Konto gewechselt'
/** Folders within each other. Deeper ones from before stay usable. */
export const maxDepth = 100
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
