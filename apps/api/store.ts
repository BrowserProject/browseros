import { execFile } from 'node:child_process'
import { createHmac } from 'node:crypto'
import type { DB, Log } from './db.ts'
import { ensure, hash } from './db.ts'
import { budget } from './limit.ts'
import { describe } from './log.ts'
import { encoding, typeOf, unchanged, year } from './static.ts'
import type { Release, Manifest } from '../../packages/contracts/index.ts'
import Fastify from 'fastify'
import { dirname } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
type Inspection = { manifest: Manifest; files: Record<string, string> }
const source = 'apps/reviewer/inspect.mjs',
  // The image contains it as a single file, see tools/bundle.mjs.
  reviewer = process.env.REVIEWER || source
// A package unpacks to up to 12 MB in a process of its own: one at a time.
const turn = budget(1, 10)
export async function inspect(bytes: Buffer) {
  const done = await turn(1)
  try {
    return await run(bytes)
  } finally {
    done()
  }
}
function run(bytes: Buffer) {
  return new Promise<Inspection>((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [
        '--max-old-space-size=128',
        '--permission',
        ...(reviewer === source ? ['--allow-fs-read=node_modules'] : []),
        '--allow-fs-read=docs/spec',
        '--allow-fs-read=' + dirname(reviewer),
        reviewer,
      ],
      { timeout: 20000, killSignal: 'SIGKILL', env: {}, maxBuffer: 20 * 1024 * 1024 },
      (err, out) => {
        const failed = (message: string) => reject(Object.assign(new Error(message), { statusCode: 400 }))
        if (err) return failed('Paketprüfung fehlgeschlagen')
        const { refused, ...found } = JSON.parse(out) as Inspection & { refused?: string }
        if (refused !== undefined) failed(refused || 'Paket ungültig')
        else resolve(found)
      },
    )
    child.stdin!.on('error', () => {})
    child.stdin!.end(bytes)
  })
}
export function store(db: DB, secret: string, origin: string, log: Log = () => {}) {
  const sign = (r: Release) =>
    createHmac('sha256', secret)
      .update(JSON.stringify([r.author, r.publisher, r.manifest, r.hash]))
      .digest('hex')
  // Read by every state request, changed by hand a few times a day.
  let cached: Promise<Release[]> | undefined
  const shown = new Map<string, Release[]>()
  function reset() {
    cached = undefined
    shown.clear()
    ready.clear()
  }
  function catalog() {
    cached ??= db
      .list<Release>('release')
      .then((all) =>
        all
          .filter((r) => r.status !== 'approved' || r.signature === sign(r))
          .sort((a, b) => b.manifest.version.localeCompare(a.manifest.version, 'en', { numeric: true })),
      )
    const current = cached
    current.catch(() => {
      if (cached === current) cached = undefined
    })
    return current
  }
  /** What a user sees; everyone without own or pending packages shares the same list. */
  async function visible(user: { id: string; review: boolean }) {
    const all = await catalog()
    const own = user.review || all.some((r) => r.author === user.id && r.status !== 'approved')
    const id = own ? user.id + user.review : ''
    let list = shown.get(id)
    if (!list) {
      list = all
        .filter((r) => r.status === 'approved' || (own && (r.author === user.id || user.review)))
        .map(({ signature, reviewer, ...r }) => ({ ...r, reports: user.review ? r.reports : [] }))
      if (cached && (await cached) === all) shown.set(id, list)
    }
    return list
  }
  async function submit(bytes: Buffer, author: string, publisher: string, description: string, seed = false) {
    ensure(bytes.length < 5 * 1024 * 1024, 'Maximal 5 MB', 413)
    const digest = hash(bytes)
    if (seed && (await db.get('release', digest))) return
    const waiting = (await catalog()).filter((r) => r.author === author && r.status === 'pending').length
    ensure(seed || waiting < 10, 'Erst die Prüfung der eingereichten Pakete abwarten', 429)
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
    ensure(
      await db.insertAll([
        ['assets', digest, index],
        ['version', id + '/' + manifest.version, digest],
        ['release', digest, r],
      ]),
      'Version oder Paket bereits vorhanden',
      409,
    )
    reset()
  }
  async function report(digest: string, name: string, reason: string) {
    await db.change<Release, void>('release', digest, (r) => {
      const rest = r.reports.filter((text) => !text.startsWith(name + ': '))
      r.reports = [name + ': ' + reason, ...rest].slice(0, 50)
    })
    reset()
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
    reset()
    await db.insert('audit', crypto.randomUUID(), { reviewer, digest, status, reason, at: Date.now() })
  }
  const policy =
    "sandbox allow-scripts; default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; frame-ancestors " +
    origin
  // Files of approved packages, checked once and then kept with their compressed form.
  const ready = new Map<string, Promise<Record<string, string>>>(),
    blobs = new Map<string, Buffer>()
  let used = 0
  function files(digest: string) {
    let found = ready.get(digest)
    if (!found) {
      found = (async () => {
        const r = await db.get<Release>('release', digest)
        ensure(r?.status === 'approved' && r.signature === sign(r))
        return (await db.get<Record<string, string>>('assets', digest)) || {}
      })()
      found.catch(() => ready.delete(digest))
      ready.set(digest, found)
    }
    return found
  }
  async function content(key: string, name = '') {
    const id = key + name,
      hit = blobs.get(id)
    blobs.delete(id)
    if (hit) {
      blobs.set(id, hit)
      return hit
    }
    const plain = await db.read(key)
    const bytes = name === 'br' ? await pack(plain) : name === 'gzip' ? await zip(plain) : plain
    if (!blobs.has(id)) used += bytes.length
    blobs.set(id, bytes)
    for (const [old, { length }] of blobs) {
      if (used <= 32 * 1048576) break
      blobs.delete(old)
      used -= length
    }
    return bytes
  }
  const server = Fastify({ keepAliveTimeout: 130000, forceCloseConnections: 'idle' })
  server.setErrorHandler((e: Error & { statusCode?: number }, _req, res) => {
    const code = e.statusCode || 500
    if (code >= 500) log('error', 'package', describe(e))
    res
      .code(code)
      .header('Cache-Control', 'no-store')
      .send({ error: code >= 500 ? 'Serverfehler' : e.message })
  })
  server.get('/:hash/*', async (req, res) => {
    const { hash: digest, '*': path } = req.params as Record<string, string>
    ensure(/^[a-f0-9]{64}$/.test(digest), 'Nicht gefunden', 404)
    const list = await files(digest)
    ensure(Object.hasOwn(list, path), 'Nicht gefunden', 404)
    const type = typeOf(path)
    res.headers({
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      Vary: 'Accept-Encoding',
      // The address contains the hash of the package. Pages carry the rules of the sandbox, which may
      // change with an update of BrowserOS, therefore they are checked again in the background.
      'Cache-Control': type.startsWith('text/html')
        ? 'public, max-age=3600, stale-while-revalidate=2592000'
        : year,
      'Content-Security-Policy': policy,
    })
    if (unchanged(req, res, 'W/"' + hash(policy + list[path]).slice(0, 20) + '"')) return res.code(304).send()
    const name = /^(text|application\/(json|wasm))/.test(type) ? encoding(req, ['br', 'gzip']) : undefined
    if (name) res.header('Content-Encoding', name)
    return res.type(type).send(await content(list[path], name))
  })
  return { catalog, visible, submit, review, report, server }
}
const pack = (bytes: Buffer) =>
    promisify(brotliCompress)(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }),
  zip = promisify<Buffer, Buffer>(gzip)
