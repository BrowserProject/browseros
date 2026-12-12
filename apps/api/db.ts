import { DatabaseSync } from 'node:sqlite'
import { Pool } from 'pg'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3'
import { createHash, randomBytes } from 'node:crypto'
export const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
export const token = () => randomBytes(32).toString('hex')
export function ensure(ok: unknown, message = 'Zugriff verweigert', statusCode = 403): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode })
}
export type Env = Record<string, string | undefined>
export async function connect(env: Env) {
  const root = env.DATA_DIR || '.data'
  await mkdir(root + '/blobs', { recursive: true })
  const pool = env.DATABASE_URL ? new Pool({ connectionString: env.DATABASE_URL }) : null
  const sqlite = pool ? null : new DatabaseSync(root + '/os.sqlite')
  sqlite?.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
  async function query(sql: string, params: string[] = []): Promise<Array<{ k: string; data: string }>> {
    if (pool)
      return (
        await pool.query(
          sql.replaceAll(
            '?',
            (() => {
              let i = 0
              return () => '$' + ++i
            })(),
          ),
          params,
        )
      ).rows
    return sqlite!.prepare(sql).all(...params) as Array<{ k: string; data: string }>
  }
  await query(
    'CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL,k TEXT NOT NULL,data TEXT NOT NULL,etag TEXT NOT NULL,PRIMARY KEY(kind,k))',
  )
  const s3 = env.S3_BUCKET
    ? new S3Client({ region: env.AWS_REGION || 'us-east-1', endpoint: env.S3_ENDPOINT, forcePathStyle: true })
    : null
  const Bucket = env.S3_BUCKET!
  if (s3 && env.CREATE_BUCKET === 'true') {
    try {
      await s3.send(new HeadBucketCommand({ Bucket }))
    } catch {
      await s3.send(new CreateBucketCommand({ Bucket }))
    }
  }
  async function get<T>(kind: string, key: string): Promise<T | undefined> {
    const [row] = await query('SELECT data FROM records WHERE kind=? AND k=?', [kind, key])
    return row ? JSON.parse(row.data) : undefined
  }
  async function list<T>(kind: string, prefix = ''): Promise<T[]> {
    return (await query('SELECT data FROM records WHERE kind=? AND k LIKE ?', [kind, prefix + '%'])).map(
      (row) => JSON.parse(row.data),
    )
  }
  async function insert(kind: string, key: string, value: unknown) {
    const data = JSON.stringify(value)
    return (
      (
        await query(
          'INSERT INTO records(kind,k,data,etag) VALUES(?,?,?,?) ON CONFLICT DO NOTHING RETURNING k',
          [kind, key, data, hash(data)],
        )
      ).length > 0
    )
  }
  async function change<T, R>(kind: string, key: string, fn: (value: T) => R): Promise<R> {
    for (let attempt = 0; attempt < 12; attempt++) {
      const [row] = await query('SELECT data FROM records WHERE kind=? AND k=?', [kind, key])
      ensure(row, 'Eintrag nicht gefunden', 404)
      const v = JSON.parse(row.data)
      const result = fn(v)
      const data = JSON.stringify(v)
      if (
        (
          await query('UPDATE records SET data=?,etag=? WHERE kind=? AND k=? AND etag=? RETURNING k', [
            data,
            hash(data),
            kind,
            key,
            hash(row.data),
          ])
        ).length
      )
        return result
    }
    throw Object.assign(new Error('Änderung wiederholen'), { statusCode: 409 })
  }
  async function put(bytes: Buffer) {
    const Key = hash(bytes)
    if (s3) await s3.send(new PutObjectCommand({ Bucket, Key, Body: bytes }))
    else {
      const tmp = root + '/blobs/' + token()
      await writeFile(tmp, bytes)
      await rename(tmp, root + '/blobs/' + Key)
    }
    return Key
  }
  async function read(Key: string) {
    if (!Key) return Buffer.alloc(0)
    ensure(/^[a-f0-9]{64}$/.test(Key))
    const bytes = s3
      ? Buffer.from(await (await s3.send(new GetObjectCommand({ Bucket, Key }))).Body!.transformToByteArray())
      : await readFile(root + '/blobs/' + Key)
    ensure(hash(bytes) === Key, 'Integritätsprüfung fehlgeschlagen', 500)
    return bytes
  }
  return {
    get,
    list,
    insert,
    change,
    put,
    read,
    remove: async (kind: string, key: string) =>
      query('DELETE FROM records WHERE kind=? AND k=?', [kind, key]),
    close: async () => {
      sqlite?.close()
      await pool?.end()
      s3?.destroy()
    },
  }
}
export type DB = Awaited<ReturnType<typeof connect>>
