import { z } from 'zod'
import { ensure } from './db.ts'
import { measure } from './accounts.ts'
import {
  type Account,
  type Result,
  type Release,
  systemFolders,
  builtins,
  maxDepth,
  type Item,
} from '../../packages/contracts/index.ts'
import { validName, createItem, lineage, inherit, free, uuid, ext } from '../../packages/files/index.ts'
const key = z
  .string()
  .min(1)
  .max(160)
  .refine((s) => !Object.hasOwn(Object.prototype, s))
const name = key.refine(validName)
const bool = z.boolean(),
  ids = z.array(key).max(500)
const settings = z
  .strictObject({
    theme: z.enum(['auto', 'dark', 'light']),
    accent: z.string().regex(/^#[a-f0-9]{6}$/i),
    wallpaper: key,
    left: bool,
    icons: bool,
    reduced: bool,
    contrast: bool,
    locale: z.enum(['de-DE', 'en-US', 'de-CH', 'fr-FR']),
    timezone: z
      .string()
      .max(100)
      .refine((id) => {
        try {
          new Intl.DateTimeFormat('de', { timeZone: id || undefined })
          return true
        } catch {
          return false
        }
      }),
    pins: ids,
    shortcuts: ids,
    defaults: z.record(key, key).refine((r) => Object.keys(r).length <= 500),
    positions: z.record(key, z.tuple([z.number(), z.number()])).refine((r) => Object.keys(r).length <= 5000),
    recent: ids,
    bookmarks: z.array(z.url({ protocol: /^https?$/ })).max(200),
    mute: bool,
    volume: z.number().min(0).max(100),
    scale: z.number().min(80).max(150),
    view: z.enum(['grid', 'list']),
    restore: bool,
    spaces: z
      .array(
        z.object({
          name: key,
          windows: z
            .array(
              z.object({
                app: key,
                folder: key.optional(),
                file: key.optional(),
                x: z.number(),
                y: z.number(),
                w: z.number(),
                h: z.number(),
                max: bool.optional(),
              }),
            )
            .max(24),
        }),
      )
      .max(30),
  })
  .partial()
const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('settings'), patch: settings }),
  z.object({ type: z.literal('create'), name, parent: key, folder: bool }),
  z.object({
    type: z.literal('write'),
    name: name.optional(),
    id: key.optional(),
    parent: key.optional(),
    rev: z.number().int().optional(),
  }),
  z.object({
    type: z.literal('file'),
    id: key.optional(),
    // delete, restore, purge, move and copy take many at once
    ids: ids.min(1).optional(),
    op: z.enum(['rename', 'move', 'copy', 'delete', 'restore', 'purge', 'favorite', 'version']),
    name: name.optional(),
    parent: key.optional(),
    version: z.number().optional(),
  }),
  z.object({ type: z.literal('install'), id: key, hash: key }),
  z.object({ type: z.literal('remove'), id: key, clear: bool }),
  z.object({
    type: z.literal('storage'),
    app: key,
    hash: key,
    key,
    value: z.string().max(256000).nullable(),
  }),
])
const maxFiles = 5000,
  maxStorage = 5_000_000,
  // Part of the record that every change writes
  maxSettings = 400_000
const many = ['move', 'copy', 'delete', 'restore', 'purge']
const occupied = (i: Item) => i.history.reduce((n, v) => n + v.size, i.size),
  stored = (a: Account) =>
    Object.entries(a.storage).reduce((n, [app, data]) => n + app.length + 4 + measure(data).bytes, 1)
/** The next state of an account. Leaves `old` alone and shares with it everything that stays the same. */
export function apply(
  old: Account,
  input: unknown,
  quota: number,
  releases: Release[],
  blob?: { hash: string; size: number },
): { account: Account; result: Result } {
  const cmd = action.parse(input),
    a = { ...old, rev: old.rev + 1 },
    result: Result = {}
  // In the order of the list; replacing an entry keeps its place.
  const files = new Map<string, Item>()
  if (['create', 'write', 'file'].includes(cmd.type)) for (const i of old.items) files.set(i.id, i)
  let touched = false,
    bytes = 0
  function put(next: Item) {
    const before = files.get(next.id)
    bytes += occupied(next) - (before ? occupied(before) : 0)
    touched = true
    files.set(next.id, next)
    return next
  }
  function drop(i: Item) {
    bytes -= occupied(i)
    touched = true
    files.delete(i.id)
  }
  const chain = (id: string) => lineage([], id, files)
  function parent(id: string) {
    ensure(id === 'home' || (files.get(id)?.folder && !chain(id).some((i) => i.trash)), 'Ordner fehlt', 409)
    return id
  }
  /** Refuses folders below `limit`, unless they were that deep `before`. */
  const deep = (level: number, before = 0) =>
    ensure(
      level <= Math.max(maxDepth, before),
      'Ordner lassen sich höchstens ' + maxDepth + ' Ebenen tief verschachteln.',
      400,
    )
  const depth = () => inherit(files, 0, (_, above) => above + 1)
  let groups: Map<string, Item[]> | undefined
  /** What lay in this folder when somebody asked first. */
  function inside(id: string) {
    if (!groups) {
      groups = new Map()
      for (const i of files.values()) {
        const group = groups.get(i.parent)
        if (group) group.push(i)
        else groups.set(i.parent, [i])
      }
    }
    return groups.get(id) || []
  }
  const folders = new Map<string, { taken: Set<string>; numbers: Map<string, number> }>()
  /** A name nobody else has in this folder. `except` is the entry itself if it is there already. */
  function unique(id: string, name: string, except?: string) {
    let folder = folders.get(id)
    if (!folder) {
      const taken = new Set<string>()
      for (const i of inside(id)) if (!i.trash && i.id !== except) taken.add(i.name.toLowerCase())
      folders.set(id, (folder = { taken, numbers: new Map() }))
    }
    const found = free(folder.taken, name, undefined, folder.numbers)
    folder.taken.add(found.toLowerCase())
    return found
  }
  /** The items with everything below them. */
  function tree(roots: Item[]) {
    const found = new Set(roots)
    for (const i of found) for (const child of inside(i.id)) found.add(child)
    return found
  }
  function save(i: Item, { size, hash }: { hash?: string; size: number }) {
    const history = i.hash
      ? [{ size: i.size, hash: i.hash, rev: i.rev, time: i.time }, ...i.history].slice(0, 10)
      : i.history
    return put({ ...i, size, hash, history, rev: i.rev + 1, time: Date.now() })
  }
  switch (cmd.type) {
    case 'settings': {
      a.settings = { ...old.settings, ...cmd.patch }
      const size = measure(a.settings).chars
      ensure(size <= maxSettings || size <= measure(old.settings).chars, 'Zu viele Einstellungen', 413)
      break
    }
    case 'create': {
      const id = parent(cmd.parent)
      if (cmd.folder) deep(chain(id).length + 1)
      result.id = put(createItem(id, unique(id, cmd.name), cmd.folder)).id
      break
    }
    case 'write': {
      ensure(blob, 'Inhalte fehlen', 400)
      let i = cmd.id ? files.get(cmd.id) : undefined
      ensure(!i?.folder)
      if (cmd.id && (!i || i.rev !== cmd.rev || chain(cmd.id).some((p) => p.trash))) {
        const old = i?.name || cmd.name || 'Dokument.txt',
          suffix = ext(old)
        const label =
          old.slice(0, old.length - suffix.length).slice(0, 120) + ' (Konfliktkopie)' + suffix.slice(0, 20)
        i = createItem('documents', unique('documents', label), false)
        result.conflict = true
      }
      if (!i) {
        ensure(cmd.name && cmd.parent, 'Name und Ordner fehlen', 400)
        const id = parent(cmd.parent)
        i = createItem(id, unique(id, cmd.name), false)
      }
      i = save(i, blob)
      result.id = i.id
      result.rev = i.rev
      break
    }
    case 'file': {
      const keys = [...new Set(cmd.ids || (cmd.id ? [cmd.id] : []))]
      ensure(keys.length && (!cmd.ids || (!cmd.id && many.includes(cmd.op))), 'Ungültige Eingabe', 400)
      const list = keys.map((id) => {
        const i = files.get(id)
        ensure(i, 'Datei fehlt', 404)
        ensure(cmd.op === 'favorite' || !systemFolders.includes(id))
        return i
      })
      const [i] = list
      if (cmd.ids) result.done = list.length
      switch (cmd.op) {
        case 'favorite':
          put({ ...i, favorite: !i.favorite })
          break
        case 'rename':
          ensure(cmd.name)
          put({ ...i, name: unique(i.parent, cmd.name, i.id) })
          break
        case 'move':
        case 'copy': {
          const path = new Set(cmd.parent ? chain(cmd.parent) : [])
          ensure(cmd.parent && !list.some((i) => path.has(i)), 'Ziel ungültig', 400)
          const dest = parent(cmd.parent),
            level = depth(),
            // How far folders reach below each of them
            reach = new Map<string, number>()
          for (const i of [...files.values()]
            .filter((i) => i.folder)
            .sort((a, b) => level(b.id) - level(a.id)))
            reach.set(i.parent, Math.max(reach.get(i.parent) || 0, (reach.get(i.id) || 0) + 1))
          for (const i of list)
            if (i.folder) deep(level(dest) + 1 + (reach.get(i.id) || 0), level(i.id) + (reach.get(i.id) || 0))
          if (cmd.op === 'move') {
            for (const i of list) {
              // Already there: its own name must not count as taken.
              if (i.parent === dest && !i.trash) continue
              put({ ...i, name: unique(dest, i.name, i.id), parent: dest })
            }
            break
          }
          let count = files.size
          const trees = list.map((root) => {
            const all = tree([root])
            ensure((count += all.size) <= maxFiles, 'Speicherlimit erreicht', 413)
            return { root, all }
          })
          for (const { root, all } of trees) {
            const map = new Map([...all].map((t) => [t.id, uuid()]))
            for (const t of all)
              put({
                ...t,
                id: map.get(t.id)!,
                parent: t === root ? dest : map.get(t.parent)!,
                name: t === root ? unique(dest, t.name) : t.name,
                history: [],
                favorite: false,
              })
            if (!cmd.ids) result.id = map.get(root.id)
          }
          break
        }
        case 'delete':
          for (const i of list) put({ ...i, trash: true })
          break
        case 'purge':
          ensure(list.every((i) => i.trash))
          for (const i of tree(list)) drop(i)
          break
        case 'restore':
          // Places first, from the top down: a folder among them is a valid place again.
          for (const i of list) files.set(i.id, { ...i, trash: false })
          const level = depth(),
            lost = inherit(files, false, (i, above) => above || !!i.trash)
          for (const i of list.toSorted((a, b) => level(a.id) - level(b.id)))
            files.set(i.id, { ...i, trash: false, parent: lost(i.parent) ? 'documents' : i.parent })
          // Then names, among those that were there before.
          for (const { id } of list) files.set(id, { ...files.get(id)!, trash: true })
          for (const { id } of list) {
            const i = files.get(id)!
            put({ ...i, trash: false, name: unique(i.parent, i.name, id) })
          }
          break
        case 'version': {
          const v = i.history.find((v) => v.rev === cmd.version)
          ensure(v)
          save(i, v)
          break
        }
      }
      break
    }
    case 'install': {
      ensure(
        builtins.includes(cmd.id)
          ? cmd.hash === 'system'
          : releases.some((r) => r.manifest.id === cmd.id && r.hash === cmd.hash && r.status === 'approved'),
      )
      a.installed = { ...old.installed, [cmd.id]: cmd.hash }
      break
    }
    case 'remove': {
      const { [cmd.id]: _, ...installed } = old.installed,
        { pins, shortcuts, defaults } = old.settings
      a.installed = installed
      if (cmd.clear) {
        const { [cmd.id]: _, ...storage } = old.storage
        a.storage = storage
      }
      a.settings = {
        ...old.settings,
        pins: pins.filter((k) => k !== cmd.id),
        shortcuts: shortcuts.filter((k) => k !== cmd.id),
        defaults: Object.fromEntries(Object.entries(defaults).filter(([, v]) => v !== cmd.id)),
      }
      break
    }
    case 'storage': {
      ensure(
        old.installed[cmd.app] === cmd.hash &&
          releases.some(
            (r) =>
              r.status === 'approved' &&
              r.hash === cmd.hash &&
              r.manifest.permissions.includes('storage.private'),
          ),
      )
      const { [cmd.key]: _, ...data } = old.storage[cmd.app] || {}
      if (cmd.value !== null) data[cmd.key] = cmd.value
      a.storage = { ...old.storage, [cmd.app]: data }
      ensure(
        cmd.value === null || (measure(data).chars < 1_000_000 && stored(a) < maxStorage),
        'App-Speicher voll',
        413,
      )
      break
    }
  }
  if (touched) a.items = [...files.values()]
  if (a.storage !== old.storage) bytes += stored(a) - stored(old)
  // Whoever is over the limit must still be able to delete and to change settings.
  if (bytes > 0 || a.items.length > old.items.length) {
    const all = old.items.reduce((n, i) => n + occupied(i), stored(old)) + bytes
    ensure(
      (a.items.length <= maxFiles || a.items.length <= old.items.length) && (all <= quota || bytes <= 0),
      'Speicherlimit erreicht',
      413,
    )
  }
  return { account: a, result }
}
