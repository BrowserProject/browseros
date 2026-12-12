import { systemFolders, type Item, type Account } from '../contracts/index.ts'
export const uuid = () => crypto.randomUUID()
export function createItem(parent: string, name: string, folder: boolean, id: string = uuid()): Item {
  return { id, parent, name, folder, rev: 1, size: 0, time: Date.now(), history: [], hash: '' }
}
export const initialFiles = () =>
  systemFolders.map((key, i) =>
    createItem('home', ['Desktop', 'Dokumente', 'Downloads', 'Bilder', 'Musik', 'Videos'][i], true, key),
  )
export const ext = (name: string) => name.match(/\.[^.]+$/)?.[0].toLowerCase() || ''
export const isImage = (name: string) =>
  ['.png', '.jpeg', '.jpg', '.gif', '.webp', '.avif', '.bmp'].includes(ext(name))
export const isMedia = (name: string) => /\.(wav|mp3|ogg|mp4|webm|m4a|mov)$/i.test(name)
export const formatSize = (n: number) =>
  n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
export function lineage(items: Item[], id: string): Item[] {
  const chain: Item[] = []
  const byId = new Map(items.map((i) => [i.id, i]))
  let node = byId.get(id)
  while (node && !chain.includes(node)) {
    chain.unshift(node)
    node = byId.get(node.parent)
  }
  return chain
}
export function unique(items: Item[], parent: string, name: string, except?: string) {
  const taken = new Set(
    items.filter((i) => !i.trash && i.parent === parent && i.id !== except).map((i) => i.name.toLowerCase()),
  )
  const suffix = ext(name),
    base = name.slice(0, name.length - suffix.length)
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = base + ' (' + i + ')' + suffix
  return name
}
export function used(a: Account) {
  return (
    a.items.reduce((n, i) => n + i.size + i.history.reduce((t, v) => t + v.size, 0), 0) +
    new TextEncoder().encode(JSON.stringify(a.storage)).length
  )
}
export const validName = (name: string) =>
  !!name && name.length <= 180 && !/[/\\:*?"<>|\x00-\x1f]/.test(name) && !['.', '..'].includes(name)
