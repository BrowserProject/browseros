import { systemFolders, type Item, type Account } from '../contracts/index.ts'
export const uuid = () => crypto.randomUUID()
export function createItem(parent: string, name: string, folder: boolean, id: string = uuid()): Item {
  return { id, parent, name, folder, rev: 1, size: 0, time: Date.now(), history: [], hash: '' }
}
export const initialFiles = () =>
  systemFolders.map((key, i) =>
    createItem('home', ['Desktop', 'Dokumente', 'Downloads', 'Bilder', 'Musik', 'Videos'][i], true, key),
  )
// A leading dot starts a hidden file, not an extension
export const ext = (name: string) => name.match(/.(\.[^.]+)$/)?.[1].toLowerCase() || ''
export const isImage = (name: string) =>
  ['.png', '.jpeg', '.jpg', '.gif', '.webp', '.avif', '.bmp'].includes(ext(name))
const media: Record<string, string> = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
}
export const mediaType = (name: string) => media[ext(name)] || ''
export const isMedia = (name: string) => !!mediaType(name)
export const formatSize = (n: number) =>
  n < 1024
    ? n + ' B'
    : (n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB').replace('.', ',')
export const byId = (items: Item[]) => new Map(items.map((i) => [i.id, i]))
export function lineage(items: Item[], id: string, index = byId(items)): Item[] {
  const chain = new Set<Item>()
  let node = index.get(id)
  while (node && !chain.has(node)) {
    chain.add(node)
    node = index.get(node.parent)
  }
  return [...chain].reverse()
}
/** A value that every entry makes of the one above it, `top` in the first level. Looks at every entry once. */
export function inherit<T>(index: Map<string, Item>, top: T, make: (i: Item, above: T) => T) {
  const known = new Map<string, T>()
  return (id: string): T => {
    const path: Item[] = []
    let node = index.get(id)
    while (node && !known.has(node.id)) {
      known.set(node.id, top)
      path.push(node)
      node = index.get(node.parent)
    }
    let value = node ? known.get(node.id)! : top
    for (const i of path.reverse()) known.set(i.id, (value = make(i, value)))
    return value
  }
}
/** Folder names from the top down to `id`, for people. */
export const folderPath = (items: Item[], id: string, index?: Map<string, Item>) =>
  lineage(items, id, index)
    .map((i) => i.name)
    .join(' / ') || 'Dieser PC'
/** Ids of all items for which `test` holds or that lie below such an item, in one pass over the tree. */
export function below(items: Item[], test: (i: Item) => boolean) {
  const hit = inherit(byId(items), false, (i, above) => above || test(i))
  return new Set(items.filter((i) => hit(i.id)).map((i) => i.id))
}
export const trashed = (items: Item[]) => below(items, (i) => !!i.trash)
export const maxName = 160
export function unique(items: Item[], parent: string, name: string, except?: string) {
  const taken = new Set(
    items.filter((i) => !i.trash && i.parent === parent && i.id !== except).map((i) => i.name.toLowerCase()),
  )
  return free(taken, name)
}
/**
 * `name`, numbered if `taken` (lower case names) already has it. `numbers` remembers where to go on for the
 * same name, for many files in a row.
 */
export function free(taken: Set<string>, name: string, most = maxName, numbers?: Map<string, number>) {
  const suffix = ext(name),
    base = name.slice(0, name.length - suffix.length),
    key = name.toLowerCase()
  for (let i = numbers?.get(key) || 2; taken.has(name.toLowerCase()); i++) {
    const end = ' (' + i + ')' + suffix
    name = cut(base, most - end.length) + end
    numbers?.set(key, i + 1)
  }
  return name
}
// Never leaves half an emoji behind
const cut = (s: string, n: number) => s.slice(0, Math.max(0, n)).replace(/[\ud800-\udbff]$/, '')
export function used(a: Account) {
  return (
    a.items.reduce((n, i) => n + i.size + i.history.reduce((t, v) => t + v.size, 0), 0) +
    new TextEncoder().encode(JSON.stringify(a.storage)).length
  )
}
const forbidden = /[/\\:*?"<>|\x00-\x1f]/g
export const validName = (name: string) =>
  !!name.trim() && name.length <= maxName && name.search(forbidden) < 0 && !['.', '..'].includes(name)
/** Turns a name from another system into a valid one. */
export function safeName(name: string) {
  const clean = name.replace(forbidden, '_').trim(),
    suffix = cut(ext(clean), 20)
  const short = clean.length > maxName ? cut(clean, maxName - suffix.length) + suffix : clean
  return validName(short) ? short : 'Unbenannt'
}
