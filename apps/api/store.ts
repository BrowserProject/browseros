import { execFile } from 'node:child_process'
import { createHmac } from 'node:crypto'
import type { DB } from './db.ts'
import { ensure, hash } from './db.ts'
import type { Release, Manifest } from '../../packages/contracts/index.ts'
import Fastify from 'fastify'
type Inspection = { manifest: Manifest; files: Record<string, string> }
export function inspect(bytes: Buffer) {
  return new Promise<Inspection>((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [
        '--max-old-space-size=128',
        '--permission',
        '--allow-fs-read=node_modules',
        '--allow-fs-read=docs/spec',
        '--allow-fs-read=apps/reviewer',
        'apps/reviewer/inspect.mjs',
      ],
      { timeout: 8000, env: {}, maxBuffer: 20 * 1024 * 1024 },
      (err, out, stderr) => {
        if (err)
          return reject(
            Object.assign(
              new Error(
                stderr.includes('node:') ? 'Paketprüfung fehlgeschlagen' : stderr || 'Paket ungültig',
              ),
              { statusCode: 400 },
            ),
          )
        try {
          resolve(JSON.parse(out))
        } catch {
          reject(new Error('Paketprüfung abgebrochen'))
        }
      },
    )
    child.stdin!.on('error', () => {})
    child.stdin!.end(bytes)
  })
}
export function store(db: DB, secret: string, origin: string) {
  const sign = (r: Release) =>
    createHmac('sha256', secret)
      .update(JSON.stringify([r.author, r.publisher, r.manifest, r.hash]))
      .digest('hex')
  async function catalog() {
    const all = await db.list<Release>('release')
    return all
      .filter((r) => r.status !== 'approved' || r.signature === sign(r))
      .sort((a, b) => b.manifest.version.localeCompare(a.manifest.version, 'en', { numeric: true }))
  }
  async function submit(bytes: Buffer, author: string, publisher: string, description: string, seed = false) {
    ensure(bytes.length < 5 * 1024 * 1024, 'Maximal 5 MB', 413)
    const digest = hash(bytes)
    if (seed && (await db.get('release', digest))) return
    const { manifest, files } = await inspect(bytes)
    const id = manifest.id
    if (seed && (await db.get('version', id + '/' + manifest.version))) return
    if (!(await db.insert('owner', id, author)))
      ensure((await db.get('owner', id)) === author, 'App-ID bereits vergeben', 409)
    const current = (await catalog()).find((r) => r.manifest.id === id)
    ensure(
      !current || current.manifest.version.localeCompare(manifest.version, 'en', { numeric: true }) < 0,
      'Versionsnummer erhöhen',
      409,
    )
    const r: Release = {
      manifest,
      author,
      publisher,
      description,
      status: seed ? 'approved' : 'pending',
      hash: digest,
      reason: '',
      reports: [],
      at: Date.now(),
    }
    if (seed) {
      r.reviewer = 'BrowserOS'
      r.signature = sign(r)
    }
    const index: Record<string, string> = {}
    for (const [path, data] of Object.entries(files)) index[path] = await db.put(Buffer.from(data, 'base64'))
    await db.put(bytes)
    await db.insert('assets', digest, index)
    ensure(await db.insert('version', id + '/' + manifest.version, digest), 'Version vorhanden', 409)
    ensure(await db.insert('release', digest, r), 'Paket bereits vorhanden', 409)
  }
  async function review(
    digest: string,
    reviewer: string,
    status: 'approved' | 'blocked' | 'rejected',
    reason: string,
  ) {
    await db.change<Release, void>('release', digest, (r) => {
      ensure(r.author !== reviewer)
      ensure(status === 'blocked' ? r.status === 'approved' : r.status === 'pending')
      Object.assign(r, { reviewer, status, reason })
      if (status === 'approved') r.signature = sign(r)
    })
    await db.insert('audit', crypto.randomUUID(), { reviewer, digest, status, reason, at: Date.now() })
  }
  const server = Fastify()
  server.get('/:hash/*', async (req, res) => {
    const { hash: digest, '*': path } = req.params as Record<string, string>
    const r = await db.get<Release>('release', digest)
    ensure(r?.status === 'approved' && r.signature === sign(r))
    const assets = await db.get<Record<string, string>>('assets', digest)
    ensure(assets && Object.hasOwn(assets, path), 'Nicht gefunden', 404)
    const types: Record<string, string> = {
      html: 'text/html',
      js: 'text/javascript',
      mjs: 'text/javascript',
      css: 'text/css',
      png: 'image/png',
      webp: 'image/webp',
      jpg: 'image/jpeg',
      json: 'application/json',
      wasm: 'application/wasm',
      woff2: 'font/woff2',
    }
    return res
      .headers({
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
          "sandbox allow-scripts; default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; frame-ancestors " +
          origin,
      })
      .type(types[path.split('.').pop()!] || 'application/octet-stream')
      .send(await db.read(assets[path]))
  })
  return { catalog, submit, review, server }
}
