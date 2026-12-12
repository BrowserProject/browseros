import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync, unzipSync, strToU8 } from 'fflate'
import { build } from '../apps/api/server.ts'
import { inspect } from '../apps/api/store.ts'
import { spawn, layout, resume, focus, fit, snap } from '../packages/core/index.ts'
import type { State, Action, Item } from '../packages/contracts/index.ts'
const origin = 'http://localhost:5173'
const authHeaders = { 'x-browseros': '1', origin }
const appZip = await readFile('dist/notes.bosapp')
test('Fenster bleiben erreichbar und Layout skaliert', () => {
  const big = { w: 1200, h: 760 },
    small = { w: 690, h: 450 }
  const a = spawn({ app: 'editor', file: 'x' }, big, 0, 600, 380)
  const b = spawn({ app: 'browser', service: 'secret' }, big, 1, 900, 600)
  assert.equal(focus([a, b], a.pid)[1].pid, a.pid)
  const saved = layout([a, b], big)
  assert.equal(saved.length, 1)
  const [scaled] = resume(saved, small)
  assert.deepEqual([scaled.w, scaled.h, scaled.file], [345, 225, 'x'])
  assert.deepEqual(snap('rightbottom', big), { x: 600, y: 380, w: 600, h: 380 })
  assert.deepEqual(fit({ x: 100, y: 200, w: 1000, h: 800 }, small), { x: 0, y: 0, ...small })
})
test('Paketprüfung mit Manifest, Pfaden und Rechten', async () => {
  const { manifest } = await inspect(appZip)
  assert.equal(manifest.id, 'org.browserproject.notes')
  const files = unzipSync(appZip)
  await assert.rejects(inspect(Buffer.from(zipSync({ ...files, '../oops.js': new Uint8Array() }))))
  await assert.rejects(
    inspect(
      Buffer.from(
        zipSync({
          ...files,
          'manifest.json': strToU8(JSON.stringify({ ...manifest, permissions: ['admin'] })),
        }),
      ),
    ),
  )
  await assert.rejects(
    inspect(Buffer.from(zipSync({ ...files, 'manifest.json': strToU8('{"id":"a.b","id":"a.b"}') }))),
  )
})
test('Konten, Geräte, Dateien, Freigabe und Widerruf', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bos-'))
  const app = await build({
    DATA_DIR: root,
    REVIEWERS: 'moderator',
    ENGINE: 'off',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    S3_ENDPOINT: process.env.TEST_S3_ENDPOINT,
    S3_BUCKET: process.env.TEST_BUCKET,
    CREATE_BUCKET: 'true',
  })
  t.after(async () => {
    await app.close()
    await rm(root, { recursive: true, force: true })
  })
  const run = crypto.randomUUID().slice(0, 8)
  const password = crypto.randomUUID()
  async function login(name: string, type = 'register') {
    const res = await app.app.inject({
      method: 'POST',
      url: '/api/v1/session',
      headers: authHeaders,
      payload: { name, password, type },
    })
    assert.equal(res.statusCode, 200, res.body)
    const cookie = res.headers['set-cookie']!.toString().split(';')[0]
    const get = (path: string) => app.app.inject({ url: '/api/v1/' + path, headers: { cookie } })
    const state = async () => (await get('state')).json<State>()
    const post = (path: string, payload: object, extra: Record<string, string> = {}) =>
      app.app.inject({
        method: 'POST',
        url: '/api/v1/' + path,
        payload,
        headers: { cookie, ...authHeaders, ...extra },
      })
    const act = (cmd: Action, op: string = crypto.randomUUID()) => post('action', cmd, { 'x-request-id': op })
    const write = (cmd: Action, text: string, op: string = crypto.randomUUID()) =>
      post('action', Buffer.from(text), {
        'x-request-id': op,
        'x-command': encodeURIComponent(JSON.stringify(cmd)),
        'content-type': 'application/octet-stream',
      })
    return { state, get, post, act, write }
  }
  const alice = await login('alice' + run),
    other = await login('bob' + run),
    second = await login('alice' + run, 'login'),
    registered = await login('moderator'),
    reviewer = await login('moderator', 'login')
  assert.equal((await alice.state()).sessions.length, 2)
  assert.equal(
    (await alice.post('action', { type: 'settings' }, { origin: 'http://invalid' })).statusCode,
    403,
  )
  const key = crypto.randomUUID(),
    cmd = { type: 'write', name: 'notes.txt', parent: 'documents' }
  const result = await alice.write(cmd, 'Hello', key)
  assert.equal(result.statusCode, 200, result.body)
  const { id, rev } = result.json()
  assert.equal((await second.write(cmd, 'Hello', key)).json().id, id)
  assert.equal((await second.get('file/' + id)).body, 'Hello')
  assert.equal((await other.get('file/' + id)).statusCode, 404)
  assert.equal((await other.act({ type: 'file', op: 'delete', id })).statusCode, 404)
  await Promise.all([
    alice.act({ type: 'settings', patch: { theme: 'dark' } }),
    second.act({ type: 'settings', patch: { left: true } }),
  ])
  const s = await second.state()
  assert.equal(s.settings.theme, 'dark')
  assert.equal(s.settings.left, true)
  const writes = await Promise.all([
    alice.write({ type: 'write', id, rev }, 'A'),
    second.write({ type: 'write', id, rev }, 'B'),
  ])
  assert.equal(writes.filter((r) => r.json().conflict).length, 1)
  assert.equal((await alice.get('file/' + id + '?rev=' + rev)).body, 'Hello')
  const content = await Promise.all(
    (await alice.state()).items
      .filter((i) => !i.folder)
      .map(async (i) => (await alice.get('file/' + i.id)).body),
  )
  assert.deepEqual(content.sort(), ['A', 'B'])
  for (const op of ['delete', 'restore'])
    assert.equal((await alice.act({ type: 'file', id, op })).statusCode, 200)
  const folder = (await alice.act({ type: 'create', name: 'Test', parent: 'desktop', folder: true })).json()
    .id
  assert.equal((await alice.act({ type: 'file', id: folder, parent: folder, op: 'move' })).statusCode, 400)
  const files = unzipSync(appZip),
    manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']))
  const appId = 'test.publisher.app' + run
  async function submit(version: string) {
    const bytes = Buffer.from(
      zipSync({ ...files, 'manifest.json': strToU8(JSON.stringify({ ...manifest, id: appId, version })) }),
    )
    const r = await alice.post('submit', bytes, {
      'x-description': 'Testversion',
      'content-type': 'application/octet-stream',
    })
    assert.equal(r.statusCode, 200, r.body)
    return (await reviewer.state()).catalog.find(
      (r) => r.manifest.id === appId && r.manifest.version === version,
    )!
  }
  const v1 = await submit('1.0.0')
  assert.equal(v1.status, 'pending')
  assert.ok(!(await other.state()).catalog.find((r) => r.hash === v1.hash))
  const install = { type: 'install', id: appId, hash: v1.hash }
  assert.equal((await other.act(install)).statusCode, 403)
  const decision = { status: 'approved', reason: 'Geprüft', hash: v1.hash }
  assert.equal((await alice.post('review', decision)).statusCode, 403)
  assert.equal((await reviewer.post('review', decision)).statusCode, 200)
  assert.equal((await other.act(install)).statusCode, 200)
  const url = '/' + v1.hash + '/index.html'
  const asset = await app.packages.server.inject({ url })
  assert.equal(asset.statusCode, 200)
  assert.match(String(asset.headers['content-security-policy']), /sandbox allow-scripts/)
  assert.equal((await submit('1.1.0')).status, 'pending')
  assert.equal((await other.state()).installed[appId], v1.hash)
  await reviewer.post('review', { ...decision, status: 'blocked' })
  assert.equal((await app.packages.server.inject({ url })).statusCode, 403)
  assert.equal((await other.act(install)).statusCode, 403)
  assert.equal((await other.post('ticket', { pid: crypto.randomUUID(), service: 'private' })).statusCode, 403)
  await alice.post('revoke', { id: s.sessions.find((k) => k.current)!.id })
  assert.equal((await second.get('state')).statusCode, 401)
  assert.equal((await alice.get('state')).statusCode, 200)
})
