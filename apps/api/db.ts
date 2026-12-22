import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { Pool } from 'pg'
import { mkdir, open as openFile, readdir, writeFile, rename, rm, stat } from 'node:fs/promises'
import { Transform, type Readable } from 'node:stream'
import { setImmediate as breathe } from 'node:timers/promises'
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3'
import { createHash, randomBytes } from 'node:crypto'
import { number } from './env.ts'
export const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
export const token = () => randomBytes(32).toString('hex')
/** `retry`: seconds after which the same request makes sense again. */
export function ensure(
  ok: unknown,
  message = 'Zugriff verweigert',
  statusCode = 403,
  retry?: number,
): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode, retry })
}
export type Env = Record<string, string | undefined>
export type Log = (level: 'info' | 'warn' | 'error', event: string, data?: object) => void
export type Row = { kind: string; k: string; data: string; etag: string }
export type Entry = [kind: string, key: string, value: unknown]
type Param = string | number | null
const day = 86400000
/** The parts of a file that name objects. */
type Files = { hash?: string; history: { hash?: string }[] }
function references(i: Files, use: (key: string) => void) {
  for (const { hash } of [i, ...i.history]) if (hash) use(hash)
}
export const conflict = () => Object.assign(new Error('Änderung wiederholen'), { statusCode: 409 })
const unavailable = (cause: unknown) =>
  Object.assign(new Error('Speicher nicht erreichbar', { cause }), { statusCode: 503 })
/** Records with a numeric `expires` disappear on their own once that time has passed. */
function columns([kind, key, value]: Entry, etag?: string): Param[] {
  const data = JSON.stringify(value),
    expires = (value as { expires?: unknown } | null)?.expires
  return [kind, key, data, etag ?? hash(data), typeof expires === 'number' ? Math.round(expires) : null]
}
export async function connect(env: Env, log: Log = () => {}) {
  const root = env.DATA_DIR || '.data'
  await mkdir(root + '/blobs', { recursive: true })
  const pool = env.DATABASE_URL
    ? new Pool({
        connectionString: env.DATABASE_URL,
        max: number(env, 'DATABASE_POOL', 10),
        connectionTimeoutMillis: 5000,
        statement_timeout: 15000,
        query_timeout: 20000,
        keepAlive: true,
      })
    : null
  // An idle connection that breaks (database restart) must not end the process.
  pool?.on('error', (e) => log('error', 'database', { reason: e.message }))
  const sqlite = pool ? null : new DatabaseSync(root + '/os.sqlite')
  sqlite?.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;')
  const statements = new Map<string, StatementSync>(),
    prepared = new Map<string, { name?: string; text: string }>()
  async function query(sql: string, params: (Param | Param[])[] = []): Promise<Row[]> {
    if (pool) {
      let query = prepared.get(sql)
      if (!query) {
        let i = 0
        const text = sql.replaceAll('?', () => '$' + ++i)
        // With a name every connection parses and plans it once.
        prepared.set(sql, (query = { text, ...(i && { name: hash(text).slice(0, 16) }) }))
      }
      try {
        return (await pool.query({ ...query, values: params })).rows
      } catch (e) {
        if (String((e as { code?: string }).code).startsWith('23')) throw e
        throw unavailable(e)
      }
    }
    let statement = statements.get(sql)
    if (!statement) statements.set(sql, (statement = sqlite!.prepare(sql)))
    return statement.all(...(params as Param[])) as Row[]
  }
  /** Before anything else: whoever starts while the database is still away starts again. */
  async function reach(check: Promise<unknown>) {
    try {
      await check
    } catch (e) {
      await pool?.end()
      throw e
    }
  }
  if (pool) await reach(query('SELECT 1 AS k'))
  // Keys compare byte by byte in both databases, so a prefix is a range of the primary key.
  await query(
    `CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL,k TEXT ${pool ? 'COLLATE "C" ' : ''}NOT NULL,data TEXT NOT NULL,etag TEXT NOT NULL,expires BIGINT,PRIMARY KEY(kind,k))`,
  )
  if (pool) {
    const old = await query(
      "SELECT column_name AS k FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='records' AND (column_name='expires' OR (column_name='k' AND collation_name='C'))",
    )
    if (!old.some((c) => c.k === 'k')) await query('ALTER TABLE records ALTER COLUMN k TYPE TEXT COLLATE "C"')
    if (!old.some((c) => c.k === 'expires')) {
      await query('ALTER TABLE records ADD COLUMN expires BIGINT')
      await query(
        "UPDATE records SET expires=(data::json->>'expires')::numeric::bigint WHERE kind IN ('session','challenge')",
      )
    }
  } else if (
    !(await query("SELECT name AS k FROM pragma_table_info('records') WHERE name='expires'")).length
  ) {
    await query('ALTER TABLE records ADD COLUMN expires BIGINT')
    await query(
      "UPDATE records SET expires=json_extract(data,'$.expires') WHERE kind IN ('session','challenge')",
    )
  }
  await query('CREATE INDEX IF NOT EXISTS records_expires ON records(expires) WHERE expires IS NOT NULL')
  const s3 = env.S3_BUCKET
    ? new S3Client({
        region: env.AWS_REGION || 'us-east-1',
        endpoint: env.S3_ENDPOINT,
        forcePathStyle: true,
        maxAttempts: 3,
        // The key already is the SHA-256 of the content.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        requestHandler: {
          connectionTimeout: 3000,
          requestTimeout: 30000,
          throwOnRequestTimeout: true,
          httpAgent: { keepAlive: true, maxSockets: 50 },
          httpsAgent: { keepAlive: true, maxSockets: 50 },
        },
      })
    : null
  const Bucket = env.S3_BUCKET!
  if (s3 && env.CREATE_BUCKET === 'true') {
    const create = () => s3.send(new CreateBucketCommand({ Bucket }))
    await reach(object(() => s3.send(new HeadBucketCommand({ Bucket })).catch(create)))
  }
  async function get<T>(kind: string, key: string): Promise<T | undefined> {
    const [row] = await query('SELECT data FROM records WHERE kind=? AND k=?', [kind, key])
    return row ? JSON.parse(row.data) : undefined
  }
  async function rows(kind: string, prefix = '') {
    return query('SELECT k,data,etag FROM records WHERE kind=? AND k>=? AND k<? ORDER BY k', [
      kind,
      prefix,
      prefix + '\u{10FFFF}',
    ])
  }
  async function list<T>(kind: string, prefix = ''): Promise<T[]> {
    return (await rows(kind, prefix)).map((row) => JSON.parse(row.data))
  }
  /** Walks through all records of a kind without holding them in memory at the same time. */
  async function* each<T>(kind: string, size = 25): AsyncGenerator<[string, T, string]> {
    for (let last = ''; ;) {
      const page = await query('SELECT k,data,etag FROM records WHERE kind=? AND k>? ORDER BY k LIMIT ?', [
        kind,
        last,
        size,
      ])
      for (const row of page) yield [row.k, JSON.parse(row.data), row.etag]
      if (page.length < size) return
      last = page.at(-1)!.k
      await breathe()
    }
  }
  async function insert(kind: string, key: string, value: unknown) {
    return (
      (
        await query(
          'INSERT INTO records(kind,k,data,etag,expires) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING k',
          columns([kind, key, value]),
        )
      ).length > 0
    )
  }
  /** Inserts all records or none; false when one of the keys is taken. */
  async function insertAll(entries: Entry[]) {
    try {
      await query(
        'INSERT INTO records(kind,k,data,etag,expires) VALUES' + entries.map(() => '(?,?,?,?,?)').join(','),
        entries.flatMap((e) => columns(e)),
      )
      return true
    } catch (e) {
      const { code, errcode } = e as { code?: string; errcode?: number }
      if (code?.startsWith('23') || (errcode && (errcode & 255) === 19)) return false
      throw e
    }
  }
  const locks = new Map<string, { tail: Promise<unknown>; waiting: number }>()
  /** Changes of one record queue up here instead of overtaking and repeating each other. */
  async function exclusive<R>(id: string, fn: () => Promise<R>): Promise<R> {
    const lock = locks.get(id) || { tail: Promise.resolve(), waiting: 0 }
    ensure(lock.waiting < 100, 'Zu viele gleichzeitige Änderungen', 429, 1)
    locks.set(id, lock)
    lock.waiting++
    const run = lock.tail.then(fn)
    lock.tail = run.catch(() => {})
    try {
      return await run
    } finally {
      if (!--lock.waiting) locks.delete(id)
    }
  }
  /** Changes a record in place. */
  async function change<T, R>(kind: string, key: string, fn: (value: T) => R): Promise<R> {
    return exclusive(kind + '/' + key, async () => {
      // Another process may still write between reading and writing.
      for (let attempt = 0; attempt < 12; attempt++) {
        const [row] = await query('SELECT data,etag FROM records WHERE kind=? AND k=?', [kind, key])
        ensure(row, 'Eintrag nicht gefunden', 404)
        const v = JSON.parse(row.data)
        const result = fn(v)
        if (JSON.stringify(v) === row.data || (await replace([kind, key, v], row.etag))) return result
      }
      throw conflict()
    })
  }
  /**
   * Replaces a record that still has the etag `old`. Only then, and in the same transaction, it also writes
   * `puts` (new or existing records) and deletes `drops`. False when somebody else was faster.
   */
  async function replace(
    entry: Entry,
    old: string,
    { etag, puts = [], drops = [] }: { etag?: string; puts?: Entry[]; drops?: [string, string][] } = {},
  ) {
    for (const [kind, , value] of puts)
      if (fresh && kind === 'item') references(value as Files, (k) => fresh!.add(k))
    const [kind, key, data, next, expires] = columns(entry, etag),
      update = 'UPDATE records SET data=?,etag=?,expires=? WHERE kind=? AND k=? AND etag=? RETURNING k',
      params = [data, next, expires, kind, key, old]
    if (!puts.length && !drops.length) return (await query(update, params)).length > 0
    const rows = puts.map((e) => columns(e, ''))
    if (pool) {
      const column = (i: number) => rows.map((r) => r[i])
      return (
        (
          await query(
            `WITH changed AS (${update}),
            gone AS (DELETE FROM records r USING unnest(?::text[],?::text[]) AS d(kind,k),changed WHERE r.kind=d.kind AND r.k=d.k),
            saved AS (INSERT INTO records(kind,k,data,etag,expires) SELECT p.* FROM unnest(?::text[],?::text[],?::text[],?::text[],?::bigint[]) AS p,changed
              ON CONFLICT(kind,k) DO UPDATE SET data=excluded.data,etag=excluded.etag,expires=excluded.expires)
            SELECT k FROM changed`,
            [...params, drops.map((d) => d[0]), drops.map((d) => d[1]), ...[0, 1, 2, 3, 4].map(column)],
          )
        ).length > 0
      )
    }
    // Synchronous from BEGIN to COMMIT, nothing else can run in between.
    sqlite!.exec('BEGIN IMMEDIATE')
    try {
      const hit = sqlite!.prepare(update).all(...params).length > 0
      if (hit) {
        const remove = sqlite!.prepare('DELETE FROM records WHERE kind=? AND k=?'),
          save = sqlite!.prepare(
            'INSERT INTO records(kind,k,data,etag,expires) VALUES(?,?,?,?,?) ON CONFLICT(kind,k) DO UPDATE SET data=excluded.data,etag=excluded.etag,expires=excluded.expires',
          )
        for (const d of drops) remove.run(...d)
        for (const row of rows) save.run(...row)
      }
      sqlite!.exec('COMMIT')
      return hit
    } catch (e) {
      sqlite!.exec('ROLLBACK')
      throw e
    }
  }
  // Objects written while a collection runs, and objects it is deleting right now.
  let fresh: Set<string> | undefined
  const deleting = new Map<string, Promise<unknown>>()
  async function object<T>(run: () => Promise<T>) {
    try {
      return await run()
    } catch (e) {
      const missing = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404
      throw missing ? new Error('Objekt fehlt', { cause: e }) : unavailable(e)
    }
  }
  async function put(bytes: Buffer) {
    const Key = hash(bytes)
    fresh?.add(Key)
    await deleting.get(Key)
    // Always written, even if it exists: the new date protects it from the collection.
    if (s3) await object(() => s3.send(new PutObjectCommand({ Bucket, Key, Body: bytes })))
    else {
      const tmp = root + '/blobs/' + token()
      await writeFile(tmp, bytes)
      await rename(tmp, root + '/blobs/' + Key)
    }
    return Key
  }
  /** Content as a stream; a whole object is verified, its last part is held back until the hash matches. */
  async function open(Key: string, range?: { start: number; end: number }): Promise<Readable> {
    ensure(/^[a-f0-9]{64}$/.test(Key))
    const source = s3
      ? await object(
          async () =>
            (
              await s3.send(
                new GetObjectCommand({
                  Bucket,
                  Key,
                  Range: range && 'bytes=' + range.start + '-' + range.end,
                }),
              )
            ).Body as Readable,
        )
      : (await openFile(root + '/blobs/' + Key)).createReadStream(range)
    if (range) return source
    const digest = createHash('sha256')
    let held: Buffer | undefined
    const check = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        digest.update(chunk)
        if (held) this.push(held)
        held = chunk
        done()
      },
      flush(done) {
        if (digest.digest('hex') !== Key) return done(new Error('Integritätsprüfung fehlgeschlagen'))
        done(null, held)
      },
    })
    source.on('error', (e) => check.destroy(e))
    check.on('close', () => source.destroy())
    return source.pipe(check)
  }
  async function read(Key: string) {
    if (!Key) return Buffer.alloc(0)
    const parts: Buffer[] = []
    for await (const part of await open(Key)) parts.push(part)
    return Buffer.concat(parts)
  }
  /** Keys of all objects last written before the given time. */
  async function* objects(before: number): AsyncGenerator<string> {
    if (!s3) {
      for (const name of await readdir(root + '/blobs')) {
        const info = await stat(root + '/blobs/' + name).catch(() => null)
        if (info && info.mtimeMs < before) yield name
      }
      return
    }
    for (let ContinuationToken: string | undefined; ;) {
      const page = await s3.send(new ListObjectsV2Command({ Bucket, ContinuationToken }))
      for (const o of page.Contents || []) if (o.LastModified!.getTime() < before) yield o.Key!
      if (!page.IsTruncated) return
      ContinuationToken = page.NextContinuationToken
    }
  }
  /**
   * Deletes objects no account and no package refers to. Safe while people work:
   * only objects older than `age` are candidates, they are listed before the references are read, and `fresh`
   * has the keys that were written again meanwhile, as an object or as part of a file (a copy may appear where
   * this has already looked). Requires a single server process per bucket.
   */
  async function collect(age = day) {
    if (fresh) return 0
    fresh = new Set()
    let removed = 0
    try {
      const candidates = new Set<string>()
      for await (const key of objects(Date.now() - age)) if (/^[a-f0-9]{64}$/.test(key)) candidates.add(key)
      if (candidates.size) {
        for await (const [, item] of each<Files>('item', 500))
          references(item, (key) => candidates.delete(key))
        for await (const [digest, files] of each<Record<string, string>>('assets')) {
          candidates.delete(digest)
          for (const key of Object.values(files)) candidates.delete(key)
        }
      }
      const rest = [...candidates]
      while (rest.length) {
        const batch = rest.splice(0, 500).filter((key) => !fresh!.has(key))
        if (!batch.length) continue
        const run = s3
          ? s3.send(
              new DeleteObjectsCommand({
                Bucket,
                Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
              }),
            )
          : Promise.all(batch.map((key) => rm(root + '/blobs/' + key, { force: true })))
        const settled = run.catch(() => {})
        for (const key of batch) deleting.set(key, settled)
        try {
          await run
          removed += batch.length
        } finally {
          for (const key of batch) deleting.delete(key)
        }
      }
    } finally {
      fresh = undefined
    }
    return removed
  }
  return {
    query,
    get,
    rows,
    list,
    insert,
    insertAll,
    change,
    exclusive,
    replace,
    each,
    put,
    open,
    read,
    collect,
    remove: async (kind: string, key: string) =>
      query('DELETE FROM records WHERE kind=? AND k=?', [kind, key]),
    /**
     * Removes a user with everything stored under their ID, in one transaction. It queues up behind the changes
     * of the account: the statement would not see what a running one is about to add.
     */
    removeUser: async (login: string, id: string) =>
      exclusive('account/' + id, () =>
        query(
          "DELETE FROM records WHERE (kind='login' AND k=?) OR (kind='account' AND k=?) OR (kind IN ('session','op','item','storage') AND k>=? AND k<?)",
          [login, id, id + '.', id + '.\u{10FFFF}'],
        ),
      ),
    /** Records of accounts that no longer exist. Earlier versions could leave some behind. */
    orphans: async () =>
      (
        await query(
          `DELETE FROM records WHERE kind IN ('session','op','item','storage') AND NOT EXISTS (SELECT 1 FROM records a WHERE a.kind='account' AND a.k=substr(records.k,1,${pool ? 'strpos' : 'instr'}(records.k,'.')-1)) RETURNING k`,
        )
      ).length,
    expire: async () =>
      (await query('DELETE FROM records WHERE expires IS NOT NULL AND expires<? RETURNING k', [Date.now()]))
        .length,
    /** Fails when the database or the object store does not answer. */
    async ready() {
      await Promise.all([
        query('SELECT 1 AS k'),
        s3 && object(() => s3.send(new HeadBucketCommand({ Bucket }))),
      ])
    },
    close: async () => {
      sqlite?.close()
      await pool?.end()
      s3?.destroy()
    },
  }
}
export type DB = Awaited<ReturnType<typeof connect>>
