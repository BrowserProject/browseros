import { mkdtemp, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import type { TestContext } from 'node:test'
import { Client } from 'pg'
import { build } from '../apps/api/server.ts'
import { connect, type DB } from '../apps/api/db.ts'
import type { Action, State } from '../packages/contracts/index.ts'
export const origin = 'http://localhost:5173',
  posts = { origin, 'x-browseros': '1' }
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** With TEST_DATABASE_URL: address of an empty schema, the other tests may use the same database. */
export async function schema(sql = '') {
  const url = process.env.TEST_DATABASE_URL
  if (!url) return
  const name = 'test_' + crypto.randomUUID().slice(0, 8),
    client = new Client(url)
  await client.connect()
  await client.query('CREATE SCHEMA ' + name + '; SET search_path=' + name + ';' + sql)
  await client.end()
  return url + '?options=' + encodeURIComponent('-c search_path=' + name)
}
/** A server with its own data. `again` stops it and starts it with the same data. */
export async function start(t: TestContext, env: Record<string, string | undefined> = {}) {
  const dir = await mkdtemp(tmpdir() + '/bos-test-')
  const all = { DATA_DIR: dir, DATABASE_URL: await schema(), ENGINE: 'off', TRUST_PROXY: 'true', ...env }
  let server = await build(all)
  t.after(async () => {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  })
  let address = 0
  async function guest(headers = {}) {
    const r = await server.app.inject({
      method: 'POST',
      url: '/api/v1/session',
      headers: { ...posts, 'x-forwarded-for': '10.9.0.' + ++address, ...headers },
      payload: { type: 'guest' },
    })
    const cookie = String(r.headers['set-cookie']).split(';')[0]
    const get = (path: string, headers = {}) =>
      server.app.inject({ url: '/api/v1/' + path, headers: { cookie, ...headers } })
    const act = (cmd: Action, headers = {}) =>
      server.app.inject({
        method: 'POST',
        url: '/api/v1/action',
        headers: { cookie, ...posts, 'x-request-id': crypto.randomUUID(), ...headers },
        payload: cmd,
      })
    const write = (cmd: Action, body: Buffer | string) =>
      server.app.inject({
        method: 'POST',
        url: '/api/v1/action',
        headers: {
          cookie,
          ...posts,
          'x-request-id': crypto.randomUUID(),
          'x-command': encodeURIComponent(JSON.stringify(cmd)),
          'content-type': 'application/octet-stream',
        },
        payload: Buffer.from(body),
      })
    const state = async () => (await get('state')).json<State>()
    return { cookie, get, act, write, state }
  }
  return {
    guest,
    dir,
    get server() {
      return server
    },
    async listen() {
      await server.app.listen({ host: '127.0.0.1', port: 0 })
      return (server.app.server.address() as AddressInfo).port
    },
    /** `between` gets the data while no server runs. */
    async again(between = async (_db: DB) => {}) {
      await server.close()
      const db = await connect(all)
      await between(db)
      await db.close()
      server = await build(all)
    },
  }
}
/** A request over a real connection. `send` bytes of the body leave at once, without it all of them. */
export function raw(
  port: number,
  path: string,
  headers: Record<string, string | number> = {},
  send?: number,
) {
  const size = Number(headers['content-length'] || 0)
  const req = request({
    host: '127.0.0.1',
    port,
    agent: false,
    path,
    method: size ? 'POST' : 'GET',
    headers: { ...posts, ...headers },
  })
  const answer = new Promise<number>((resolve) => {
    req.on('response', (res) => {
      res.resume()
      resolve(res.statusCode!)
    })
    req.on('error', () => resolve(0))
  })
  if (send === undefined) req.end(Buffer.alloc(size))
  else req.write(Buffer.alloc(send))
  return { req, answer }
}
export const upload = (cookie: string, size: number, type = 'application/octet-stream') => ({
  cookie,
  'content-type': type,
  'content-length': size,
  'x-request-id': crypto.randomUUID(),
  'x-command': encodeURIComponent('{"type":"write","parent":"documents","name":"x"}'),
})
