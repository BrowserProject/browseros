import { readdir, readFile, stat } from 'node:fs/promises'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { hash } from './db.ts'
export const types: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  wasm: 'application/wasm',
  woff2: 'font/woff2',
}
export const typeOf = (path: string) =>
  types[path.split('.').pop()!.toLowerCase()] || 'application/octet-stream'
export const year = 'public, max-age=31536000, immutable'
/** Best encoding of the ones offered; without a match the plain content. */
export const encoding = (req: FastifyRequest, offered: string[]) =>
  offered.find((name) =>
    new RegExp('\\b' + name + '\\b(?!\\s*;\\s*q=0(\\.0*)?\\s*(,|$))').test(
      String(req.headers['accept-encoding']),
    ),
  )
export function unchanged(req: FastifyRequest, res: FastifyReply, etag: string) {
  res.header('ETag', etag)
  return String(req.headers['if-none-match'] || '')
    .split(',')
    .some((tag) => tag.trim().replace(/^W\//, '') === etag.replace(/^W\//, ''))
}
type File = { etag: string; type: string; cache: string; body: Record<string, Buffer> }
async function load(root: string) {
  const files = new Map<string, File>()
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || /\.(br|gz)$/.test(entry.name)) continue
    const path = entry.parentPath + '/' + entry.name,
      url = path.slice(root.length)
    const plain = await readFile(path),
      body: Record<string, Buffer> = { plain }
    for (const [name, suffix] of [
      ['br', '.br'],
      ['gzip', '.gz'],
    ])
      try {
        body[name] = await readFile(path + suffix)
      } catch {}
    files.set(url, {
      etag: 'W/"' + hash(plain).slice(0, 20) + '"',
      type: typeOf(url),
      // Vite puts a content hash into every name below /assets.
      cache: url.startsWith('/assets/')
        ? year
        : /\.(webp|svg|png|jpg|avif|ico|woff2)$/.test(url)
          ? 'public, max-age=86400, stale-while-revalidate=2592000'
          : 'no-cache',
      body,
    })
  }
  return files
}
/** Serves the built desktop from memory, compressed at build time (tools/compress.mjs). */
export async function assets(app: FastifyInstance, root: string) {
  const index = root + '/index.html',
    built = async () => (await stat(index).catch(() => null))?.mtimeMs
  let version = await built(),
    files = await load(root)
  app.get('/*', async (req, res) => {
    const path = decodeURI(req.url.split('?')[0]),
      url = path === '/' ? '/index.html' : path
    // A new build during development replaces the files, the server keeps running.
    if (url === '/index.html') {
      const now = await built()
      if (now && now !== version) {
        files = await load(root)
        version = now
      }
    }
    const file = files.get(url)
    if (!file) return res.code(404).type('text/plain; charset=utf-8').send('Nicht gefunden')
    res.headers({ 'Cache-Control': file.cache, Vary: 'Accept-Encoding' })
    if (unchanged(req, res, file.etag)) return res.code(304).send()
    const name = encoding(
      req,
      ['br', 'gzip'].filter((k) => file.body[k]),
    )
    if (name) res.header('Content-Encoding', name)
    return res.type(file.type).send(file.body[name || 'plain'])
  })
}
