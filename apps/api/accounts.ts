import { randomBytes } from 'node:crypto'
import type { Account, Changes, Item, Result } from '../../packages/contracts/index.ts'
import { ensure, conflict, type DB, type Entry, type Log } from './db.ts'
/**
 * An account consists of several records, so that a change writes what it changes and nothing else:
 *   account  <id>         name, settings, installed apps and the version of the two lists below
 *   item     <id>.<file>  one file or folder; `n` keeps their order
 *   storage  <id>.<app>   the private data of one app
 * Every change replaces the first record, whose etag is new each time. It therefore stands for all of them.
 */
type Core = Omit<Account, 'items' | 'storage'> & { tags: { items: string; storage: string }; next: number }
type Stored = Item & { n?: number }
type List = 'items' | 'storage'
/** What changed in a list: its version before and the keys. */
type Step = { from: string; keys: string[] }
export type Known = {
  etag: string
  core: Core
  account: Account
  size: number
  steps: Record<List, Step[]>
  /** JSON for the devices, made when somebody needs it. */
  json: Partial<Record<List, string>>
}
const sizes = new WeakMap<object, { chars: number; bytes: number }>()
/** Length of the JSON of a value that never changes. */
export function measure(value: object) {
  let size = sizes.get(value)
  if (!size) {
    const text = JSON.stringify(value)
    sizes.set(value, (size = { chars: text.length, bytes: Buffer.byteLength(text) }))
  }
  return size
}
const version = () => randomBytes(9).toString('base64url')
const format = 2,
  kinds = { items: 'item', storage: 'storage' } as const
/** What the devices get of a file: 16 digits of the hash, and nothing about the content of old versions. */
const shown = ({ hash, history, n, ...i }: Stored) => ({
  ...i,
  hash: hash?.slice(0, 16) || undefined,
  history: history.map(({ hash, ...v }) => v),
})
/** Records for a new or converted account. */
function records({ items, storage, ...rest }: Account): { core: Core; parts: Entry[] } {
  const core: Core = { ...rest, tags: { items: version(), storage: version() }, next: items.length }
  return {
    core,
    parts: [
      ...items.map((i, n): Entry => ['item', rest.id + '.' + i.id, { ...i, n }]),
      ...Object.entries(storage).map(([app, data]): Entry => ['storage', rest.id + '.' + app, data]),
    ],
  }
}
/** Up to format 1 an account was a single record. Every account is converted on its own, in one transaction. */
async function migrate(db: DB, log: Log) {
  const found = await db.get<number>('meta', 'format')
  ensure(!found || found <= format, 'Die Daten stammen von einer neueren Version', 500)
  if (found) return
  let count = 0
  for await (const [id, old, etag] of db.each<Account & { ops?: unknown }>('account')) {
    // Converted before an interruption
    if (!old.items) continue
    // The very first version noted repeated requests here.
    const { ops, ...account } = old,
      items = [...new Map(account.items.map((i) => [i.id, i])).values()],
      { core, parts } = records({ ...account, items, storage: account.storage || {} })
    ensure(await db.replace(['account', id, core], etag, { etag: version(), puts: parts }), 'Umstellung', 500)
    count++
  }
  await db.insert('meta', 'format', format)
  if (count) log('info', 'migrated', { format, accounts: count })
}
/** Accounts, the recently used ones parsed in memory. `charge` counts the cost of large ones for their owner. */
export async function accountStore(db: DB, charge: (id: string, bytes: number) => void, log: Log) {
  await migrate(db, log)
  const cache = new Map<string, Known>(),
    limit = 48 * 1048576
  let total = 0
  const weight = ({ size, json }: Known) => size + (json.items?.length || 0) + (json.storage?.length || 0)
  function forget(id: string) {
    const known = cache.get(id)
    if (known) total -= weight(known)
    cache.delete(id)
  }
  /** Keeps an account, the least recently used ones go first. */
  function keep(known: Known) {
    const { id } = known.account
    forget(id)
    cache.set(id, known)
    total += weight(known)
    for (const old of cache.keys()) {
      if (total <= limit || old === id) break
      forget(old)
    }
    return known
  }
  const loading = new Map<string, Promise<Known>>()
  async function read(id: string): Promise<Known> {
    const before = cache.get(id)
    // One statement, so that all records belong together.
    const rows = await db.query(
      "SELECT kind,k,data,etag FROM records WHERE (kind='account' AND k=?) OR (kind IN ('item','storage') AND k>=? AND k<?)",
      [id, id + '.', id + '.\u{10FFFF}'],
    )
    const row = rows.find((r) => r.kind === 'account')
    ensure(row, 'Konto fehlt', 401)
    const core: Core = JSON.parse(row.data),
      { tags, next, ...rest } = core,
      items: Stored[] = [],
      storage: Account['storage'] = {}
    let size = 0
    for (const r of rows) {
      size += r.data.length
      if (r.kind === 'item') items.push(JSON.parse(r.data))
      else if (r.kind === 'storage') storage[r.k.slice(id.length + 1)] = JSON.parse(r.data)
    }
    items.sort((a, b) => a.n! - b.n!)
    charge(id, size)
    const known: Known = {
      etag: row.etag,
      core,
      account: { ...rest, items, storage },
      size: size + 500,
      steps: { items: [], storage: [] },
      json: {},
    }
    // A change meanwhile has left something newer.
    return cache.get(id) === before ? keep(known) : known
  }
  function load(id: string) {
    let running = loading.get(id)
    if (!running) loading.set(id, (running = read(id).finally(() => loading.delete(id))))
    return running
  }
  /** The account as of `etag`, or a newer one. */
  async function at(id: string, etag: string): Promise<Known> {
    const known = cache.get(id)
    if (known?.etag === etag) {
      cache.delete(id)
      cache.set(id, known)
      return known
    }
    const joined = loading.has(id),
      found = await load(id)
    // A read that was already running may have started before that change.
    return joined && found.etag !== etag ? load(id) : found
  }
  /** Records that turn one state of an account into the next. The objects tell what changed, by identity. */
  function difference({ core, account: old }: Known, next: Account) {
    const { id } = core,
      changed: Record<List, string[]> = { items: [], storage: [] },
      puts: Entry[] = [],
      drops: [string, string][] = []
    let ordinal = core.next
    if (next.items !== old.items) {
      const before = new Map(old.items.map((i) => [i.id, i]))
      for (const i of next.items as Stored[]) {
        const known: Stored | undefined = before.get(i.id)
        before.delete(i.id)
        if (known === i) continue
        i.n = known ? known.n : ordinal++
        puts.push(['item', id + '.' + i.id, i])
        changed.items.push(i.id)
      }
      for (const key of before.keys()) {
        drops.push(['item', id + '.' + key])
        changed.items.push(key)
      }
    }
    for (const app of new Set([...Object.keys(old.storage), ...Object.keys(next.storage)])) {
      if (old.storage[app] === next.storage[app]) continue
      if (next.storage[app]) puts.push(['storage', id + '.' + app, next.storage[app]])
      else drops.push(['storage', id + '.' + app])
      changed.storage.push(app)
    }
    const { items, storage, ...rest } = next,
      tags = {
        items: changed.items.length ? version() : core.tags.items,
        storage: changed.storage.length ? version() : core.tags.storage,
      }
    return { core: { ...rest, tags, next: ordinal } satisfies Core, puts, drops, changed }
  }
  /** Follows a list for devices that know an older version. Large changes are sent as a whole anyway. */
  function follow(steps: Step[], from: string, keys: string[]) {
    if (!keys.length) return steps
    return keys.length > 500 ? [] : [...steps.slice(-49), { from, keys }]
  }
  /**
   * Changes an account. `fn` gets the current one, must leave it alone and returns the next one, which shares
   * what is unchanged. `once` names the request: if it already took effect, only its result is returned.
   */
  async function change(
    id: string,
    once: { key: string; expires: number },
    fn: (account: Account) => { account: Account; result: Result },
  ): Promise<Result> {
    return db.exclusive('account/' + id, async () => {
      // Another process may still write between reading and writing.
      for (let attempt = 0; attempt < 12; attempt++) {
        const rows = await db.query(
          "SELECT kind,etag,CASE WHEN kind='op' THEN data ELSE '' END AS data FROM records WHERE (kind='account' AND k=?) OR (kind='op' AND k=?)",
          [id, once.key],
        )
        const done = rows.find((r) => r.kind === 'op'),
          row = rows.find((r) => r.kind === 'account')
        if (done) return JSON.parse(done.data).result
        ensure(row, 'Konto fehlt', 401)
        const known = await at(id, row.etag),
          { account, result } = fn(known.account),
          { core, puts, drops, changed } = difference(known, account),
          etag = version()
        const op: Entry = ['op', once.key, { result, expires: once.expires }]
        if (await db.replace(['account', id, core], known.etag, { etag, puts: [...puts, op], drops })) {
          const { json, steps } = known,
            list = (k: List) => (changed[k].length ? undefined : json[k])
          let written = 0
          for (const [kind, , value] of puts)
            written += kind === 'item' ? 400 : measure(value as object).chars
          keep({
            etag,
            core,
            account,
            // An estimate: what was replaced or deleted counts until the account is read again.
            size: Math.min(known.size + written, 16 * 1048576),
            steps: {
              items: follow(steps.items, known.core.tags.items, changed.items),
              storage: follow(steps.storage, known.core.tags.storage, changed.storage),
            },
            json: { items: list('items'), storage: list('storage') },
          })
          charge(id, written + (puts.length + drops.length) * 4096)
          return result
        }
        forget(id)
      }
      throw conflict()
    })
  }
  /** One of the lists as JSON members of the state: complete, or what changed since the version `since`. */
  function render(known: Known, list: List, since?: string): { changes?: string; full?: string } {
    const { account, steps } = known,
      start = since ? steps[list].findIndex((s) => s.from === since) : -1
    if (start >= 0) {
      const keys = new Set(steps[list].slice(start).flatMap((s) => s.keys))
      if (keys.size <= 500) {
        const change: Changes = {}
        if (list === 'items') {
          const set = account.items.filter((i) => keys.has(i.id))
          for (const i of set) keys.delete(i.id)
          change.items = { set: set.map(shown), drop: [...keys] }
        } else {
          const apps = [...keys].filter((app) => account.storage[app])
          for (const app of apps) keys.delete(app)
          change.storage = {
            set: Object.fromEntries(apps.map((app) => [app, account.storage[app]])),
            drop: [...keys],
          }
        }
        return { changes: JSON.stringify(change).slice(1, -1) }
      }
    }
    let full = known.json[list]
    if (!full) {
      const value = list === 'items' ? account.items.map(shown) : account.storage
      full = known.json[list] = JSON.stringify({ [list]: value }).slice(1, -1)
      if (cache.get(account.id) === known) total += full.length
    }
    return { full }
  }
  return {
    at,
    change,
    render,
    /** Entries for a new account, to be inserted together with its login. */
    create(account: Account): Entry[] {
      const { core, parts } = records(account)
      return [['account', account.id, core], ...parts]
    },
    file: (id: string, file: string) => db.get<Item>('item', id + '.' + file),
    /** The account as it is now, for a look before a change. */
    async get(id: string) {
      const [row] = await db.query("SELECT etag FROM records WHERE kind='account' AND k=?", [id])
      ensure(row, 'Konto fehlt', 401)
      return (await at(id, row.etag)).account
    },
  }
}
export type Accounts = Awaited<ReturnType<typeof accountStore>>
