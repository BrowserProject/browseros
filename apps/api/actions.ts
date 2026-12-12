import { z } from 'zod'
import { ensure } from './db.ts'
import {
  type Account,
  type Result,
  type Release,
  systemFolders,
  builtins,
  type Item,
} from '../../packages/contracts/index.ts'
import { used, validName, createItem, lineage, unique, uuid, ext } from '../../packages/files/index.ts'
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
    defaults: z.record(key, key),
    positions: z.record(key, z.tuple([z.number(), z.number()])),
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
    id: key,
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
export type RecordData = Account & { ops: Record<string, Result> }
export function apply(
  a: RecordData,
  operation: string,
  input: unknown,
  quota: number,
  releases: Release[],
  blob?: { hash: string; size: number },
): Result {
  if (Object.hasOwn(a.ops, operation)) return a.ops[operation]
  const cmd = action.parse(input)
  const items = a.items
  const find = (id: string) => items.find((i) => i.id === id)
  function parent(id: string) {
    ensure(
      id === 'home' || (find(id)?.folder && !lineage(items, id).some((i) => i.trash)),
      'Ordner fehlt',
      409,
    )
    return id
  }
  function children(id: string) {
    return items.filter((i) => lineage(items, i.id).some((p) => p.id === id))
  }
  function save(i: Item, content: { hash: string; size: number }) {
    const { size, hash, rev, time } = i
    if (hash) i.history = [{ size, hash, rev, time }, ...i.history].slice(0, 10)
    Object.assign(i, content, { rev: rev + 1, time: Date.now() })
  }
  const result: Result = {}
  switch (cmd.type) {
    case 'settings':
      Object.assign(a.settings, cmd.patch)
      break
    case 'create': {
      const i = createItem(parent(cmd.parent), unique(items, cmd.parent, cmd.name), cmd.folder)
      items.push(i)
      result.id = i.id
      break
    }
    case 'write': {
      ensure(blob, 'Inhalte fehlen', 400)
      let i = cmd.id ? find(cmd.id) : undefined
      ensure(!i?.folder)
      if (cmd.id && (!i || i.rev !== cmd.rev || lineage(items, cmd.id).some((p) => p.trash))) {
        const old = i?.name || cmd.name || 'Dokument.txt',
          suffix = ext(old)
        const label =
          old.slice(0, old.length - suffix.length).slice(0, 120) + ' (Konfliktkopie)' + suffix.slice(0, 20)
        i = createItem('documents', unique(items, 'documents', label), false)
        items.push(i)
        result.conflict = true
      }
      if (!i) {
        ensure(cmd.name && cmd.parent, 'Name und Ordner fehlen', 400)
        i = createItem(parent(cmd.parent), unique(items, cmd.parent, cmd.name), false)
        items.push(i)
      }
      save(i, blob)
      result.id = i.id
      result.rev = i.rev
      break
    }
    case 'file': {
      const i = find(cmd.id)
      ensure(i, 'Datei fehlt', 404)
      if (cmd.op === 'favorite') {
        i.favorite = !i.favorite
        break
      }
      ensure(!systemFolders.includes(i.id))
      switch (cmd.op) {
        case 'rename':
          ensure(cmd.name)
          i.name = unique(items, i.parent, cmd.name, i.id)
          break
        case 'move':
        case 'copy': {
          ensure(cmd.parent && !lineage(items, cmd.parent).includes(i), 'Ziel ungültig', 400)
          const dest = parent(cmd.parent)
          if (cmd.op === 'move') {
            i.name = unique(items, dest, i.name, i.id)
            i.parent = dest
          } else {
            const tree = children(i.id),
              map = new Map(tree.map((t) => [t.id, uuid()]))
            for (const t of tree)
              items.push({
                ...t,
                id: map.get(t.id)!,
                parent: t === i ? dest : map.get(t.parent)!,
                name: t === i ? unique(items, dest, i.name) : t.name,
                history: [],
                favorite: false,
              })
            result.id = map.get(i.id)
          }
          break
        }
        case 'delete':
          i.trash = true
          break
        case 'purge': {
          ensure(i.trash)
          const set = new Set(children(i.id))
          a.items = items.filter((i) => !set.has(i))
          break
        }
        case 'restore':
          i.trash = false
          if (lineage(items, i.parent).some((p) => p.trash)) i.parent = 'documents'
          i.name = unique(items, i.parent, i.name, i.id)
          break
        case 'version': {
          const v = i.history.find((v) => v.rev === cmd.version)
          ensure(v)
          save(i, { size: v.size, hash: v.hash })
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
      a.installed[cmd.id] = cmd.hash
      break
    }
    case 'remove': {
      delete a.installed[cmd.id]
      if (cmd.clear) delete a.storage[cmd.id]
      a.settings.pins = a.settings.pins.filter((k) => k !== cmd.id)
      a.settings.shortcuts = a.settings.shortcuts.filter((k) => k !== cmd.id)
      for (const [k, v] of Object.entries(a.settings.defaults))
        if (v === cmd.id) delete a.settings.defaults[k]
      break
    }
    case 'storage': {
      ensure(
        a.installed[cmd.app] === cmd.hash &&
          releases.some(
            (r) =>
              r.status === 'approved' &&
              r.hash === cmd.hash &&
              r.manifest.permissions.includes('storage.private'),
          ),
      )
      const data = (a.storage[cmd.app] ??= {})
      if (cmd.value === null) delete data[cmd.key]
      else data[cmd.key] = cmd.value
      ensure(JSON.stringify(data).length < 1_000_000, 'App-Speicher voll', 413)
      break
    }
  }
  ensure(a.items.length <= 5000 && used(a) <= quota, 'Speicherlimit erreicht', 413)
  a.rev++
  a.ops[operation] = result
  const entries = Object.keys(a.ops)
  if (entries.length > 512) delete a.ops[entries[0]]
  return result
}
