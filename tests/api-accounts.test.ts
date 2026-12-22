import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, readdir, utimes } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { build } from '../apps/api/server.ts'
import { apply } from '../apps/api/actions.ts'
import { hash } from '../apps/api/db.ts'
import { posts, schema, start } from './api-help.ts'
import { defaults, type Account, type Action, type State } from '../packages/contracts/index.ts'
import { createItem, initialFiles } from '../packages/files/index.ts'
const account = (n = 0): Account => ({
  id: 'u',
  name: 'Test',
  guest: false,
  rev: 1,
  items: [
    ...initialFiles(),
    ...Array.from({ length: n }, (_, i) => ({
      ...createItem('documents', 'Datei ' + i + '.txt', false),
      hash: hash('x' + i),
      size: 10,
      history: Array.from({ length: 10 }, (_, k) => ({ size: 10, hash: hash('v' + k), rev: k + 1, time: 1 })),
    })),
  ],
  settings: defaults,
  installed: {},
  storage: {},
})
const freeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const v of Object.values(value)) freeze(v)
  }
  return value
}
/** Runs actions on an account that must never be changed in place. */
function play(first: Account) {
  let a = freeze(structuredClone(first))
  return {
    get: () => a,
    named: (name: string) => a.items.filter((i) => i.name === name),
    do(cmd: Action, blob?: { hash: string; size: number }) {
      const { account, result } = apply(a, cmd, 1e9, [], blob)
      a = freeze(account)
      return result
    },
  }
}
test('Aktionen für viele Dateien: alles oder nichts, mit eindeutigen Namen', () => {
  const p = play(account(1000))
  const ids = p.get().items.flatMap((i) => (i.folder ? [] : i.id))
  const file = (op: string, list: string[], more = {}) => p.do({ type: 'file', op, ids: list, ...more })
  const before = p.get()
  for (const [list, code] of [
    [[...ids.slice(0, 3), 'fehlt'], 404],
    [[...ids.slice(0, 3), 'documents'], 403],
    [[], undefined],
    [ids.slice(0, 501), undefined],
  ] as const)
    assert.throws(
      () => file('delete', [...list]),
      (e: { statusCode?: number }) => e.statusCode === code,
    )
  assert.throws(() => file('purge', ids.slice(0, 2)), { statusCode: 403 })
  for (const op of ['favorite', 'rename', 'version']) assert.throws(() => file(op, ids.slice(0, 2)))
  assert.throws(() => p.do({ type: 'file', op: 'delete' }))
  assert.equal(p.get(), before)
  assert.deepEqual(file('delete', ids.slice(0, 500)), { done: 500 })
  assert.equal(p.get().rev, before.rev + 1)
  file('delete', ids.slice(500))
  assert.ok(ids.every((id) => p.get().items.find((i) => i.id === id)!.trash))
  file('restore', ids.slice(0, 500))
  assert.deepEqual(file('purge', ids.slice(500)), { done: 500 })
  assert.equal(p.get().items.length, 506)
  // The same names from two folders into one, twice
  const folder = (name: string) => p.do({ type: 'create', name, parent: 'desktop', folder: true }).id!
  const [one, two, target] = ['eins', 'zwei', 'ziel'].map(folder)
  const make = (parent: string) => p.do({ type: 'create', name: 'a.txt', parent, folder: false }).id!
  const pair = [make(one), make(two)]
  file('copy', pair, { parent: target })
  file('move', pair, { parent: target })
  const names = () =>
    p
      .get()
      .items.filter((i) => i.parent === target && !i.trash)
      .map((i) => i.name)
      .sort()
  assert.deepEqual(names(), ['a (2).txt', 'a (3).txt', 'a (4).txt', 'a.txt'])
  const all = p.get().items.flatMap((i) => (i.parent === target ? i.id : []))
  file('delete', all)
  file('restore', all)
  assert.deepEqual(names(), ['a (2).txt', 'a (3).txt', 'a (4).txt', 'a.txt'], 'Namen bleiben')
  assert.throws(() => file('move', [one, target], { parent: target }), { statusCode: 400 })
})
test('Wiederherstellen legt Dateien in Ordner, die in derselben Aktion zurückkommen', () => {
  const p = play(account())
  const folder = (name: string, parent: string) => p.do({ type: 'create', name, parent, folder: true }).id!
  const outer = folder('außen', 'desktop'),
    inner = folder('innen', outer),
    file = p.do({ type: 'create', name: 'x.txt', parent: inner, folder: false }).id!
  const place = (id: string) => p.get().items.find((i) => i.id === id)!.parent
  for (const id of [file, inner, outer]) p.do({ type: 'file', op: 'delete', id })
  p.do({ type: 'file', op: 'restore', ids: [file, inner, outer] })
  assert.deepEqual([place(file), place(inner), place(outer)], [inner, outer, 'desktop'])
  for (const id of [file, inner, outer]) p.do({ type: 'file', op: 'delete', id })
  p.do({ type: 'file', op: 'restore', ids: [file, inner] })
  assert.deepEqual([place(file), place(inner)], [inner, 'documents'])
})
test('Ein Klick schreibt bei 5000 Dateien nur, was er ändert', async (t) => {
  const s = await start(t),
    user = await s.guest(),
    { id } = await user.state()
  await s.server.data.change(id, { key: id + '.x', expires: Date.now() }, (a) => ({
    account: { ...a, items: account(4990).items },
    result: {},
  }))
  const state = await user.state(),
    file = state.items.at(-1)!
  let written = 0
  const { replace } = s.server.db
  s.server.db.replace = async (entry, old, more) => {
    written = JSON.stringify([entry, more]).length
    return replace(entry, old, more)
  }
  const known = { 'x-since': state.revision!, 'x-delta': '1' }
  const set = await user.act({ type: 'settings', patch: { left: true } }, known)
  assert.ok(written < 4000, 'Einstellung: ' + written)
  assert.ok(set.body.length < 3000, 'Antwort: ' + set.body.length)
  const named = await user.act({ type: 'file', op: 'rename', id: file.id, name: 'neu.txt' }, known)
  assert.ok(written < 6000, 'Umbenennen: ' + written)
  assert.ok(named.body.length < 5000, 'Antwort: ' + named.body.length)
  assert.deepEqual(
    named.json().state.changes.items.set.map((i: { name: string }) => i.name),
    ['neu.txt'],
  )
  // Without the mark (a tab of the previous version) the list comes complete.
  const old = await user.act({ type: 'file', op: 'favorite', id: file.id }, { 'x-since': state.revision! })
  assert.equal(old.json().state.items.length, state.items.length)
  assert.equal(old.json().state.changes, undefined)
})
test('Übertragene Unterschiede ergeben denselben Stand, auch nach einem Neustart', async (t) => {
  const s = await start(t),
    user = await s.guest()
  let mine = await user.state()
  const sync = async () => {
    const { changes, ...rest } = (await user.get('state?delta=1&since=' + mine.revision)).json()
    const items = new Map((rest.items || mine.items).map((i: State['items'][0]) => [i.id, i]))
    for (const id of changes?.items?.drop || []) items.delete(id)
    for (const i of changes?.items?.set || []) items.set(i.id, i)
    mine = { ...mine, ...rest, items: [...items.values()] }
    assert.deepEqual(mine, await user.state())
    return !!changes
  }
  const ids: string[] = []
  for (let i = 0; i < 6; i++)
    ids.push((await user.write({ type: 'write', name: 'd' + i, parent: 'documents' }, 'x' + i)).json().id)
  assert.equal(await sync(), true)
  await user.act({ type: 'file', op: 'delete', ids: ids.slice(0, 2) })
  await user.act({ type: 'file', op: 'purge', ids: ids.slice(0, 2) })
  await user.act({ type: 'file', op: 'copy', ids: ids.slice(2), parent: 'desktop' })
  assert.equal(await sync(), true)
  const { epoch, items } = mine
  await s.again()
  assert.deepEqual((await user.state()).items, items, 'gleiche Reihenfolge')
  await user.act({ type: 'file', op: 'rename', id: ids[3], name: 'z' })
  await sync()
  assert.notEqual(mine.epoch, epoch)
})
test('Die Bereinigung verschont Inhalte, die währenddessen den Platz wechseln', async (t) => {
  const s = await start(t),
    { db } = s.server
  const key = await db.put(Buffer.from('bleibt')),
    file = { hash: key, history: [] }
  await db.insert('account', 'u', {})
  for (let i = 0; i < 700; i++) await db.insert('item', 'u.' + String(i).padStart(5, '0'), { history: [] })
  const etag = async () => (await db.query("SELECT etag FROM records WHERE kind='account'"))[0].etag
  // A copy with a purge of the original, back and forth between the start and the end of the list
  const places = ['u.0', 'u.9'],
    move = async (n: number) =>
      assert.ok(
        await db.replace(['account', 'u', { n }], await etag(), {
          puts: [['item', places[n % 2], file]],
          drops: [['item', places[(n + 1) % 2]]],
        }),
      )
  let n = 0
  await move(n++)
  const old = new Date(Date.now() - 2 * 86400000)
  for (let run = 0; run < 12; run++) {
    await utimes(s.dir + '/blobs/' + key, old, old)
    let busy = true
    const collecting = db.collect().finally(() => (busy = false))
    while (busy) {
      await move(n++)
      await new Promise(setImmediate)
    }
    await collecting
    assert.ok((await readdir(s.dir + '/blobs')).includes(key), 'Lauf ' + run)
  }
})
test('Einstellungen haben eine Obergrenze, Verkleinern geht immer', () => {
  const p = play(account())
  const positions = (n: number) =>
    Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i).padStart(150, 'k'), [1, 1]]))
  assert.throws(() => p.do({ type: 'settings', patch: { positions: positions(4000) } }), { statusCode: 413 })
  const big = play({ ...account(), settings: { ...defaults, positions: positions(4000) as {} } })
  big.do({ type: 'settings', patch: { positions: positions(3000) } })
  big.do({ type: 'create', name: 'n', parent: 'home', folder: true })
})
test('Konten der Vorversion werden umgestellt, auch nach einer Unterbrechung', async (t) => {
  const dir = await mkdtemp(tmpdir() + '/bos-old-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const value = 'v'.repeat(32),
    session = (id: string) => ({
      id: id + '.' + hash(value),
      user: id,
      name: id,
      guest: false,
      label: '',
      subject: '',
      since: Date.now(),
      expires: Date.now() + 3600000,
    })
  const people = Array.from({ length: 60 }, (_, i) => {
    const a = account(i === 7 ? 3000 : 3)
    a.id = 'konto' + i
    a.storage = { 'org.example.app': { text: 'ä' + i } }
    return { ...a, ops: { alt: { id: 'x' } } }
  })
  const literal = (v: unknown) => "'" + JSON.stringify(v).replaceAll("'", "''") + "'"
  const sql =
    'CREATE TABLE records (kind TEXT NOT NULL,k TEXT NOT NULL,data TEXT NOT NULL,etag TEXT NOT NULL,PRIMARY KEY(kind,k));' +
    people
      .flatMap((a) => [
        ['account', a.id, a],
        ['session', session(a.id).id, session(a.id)],
      ])
      .map(
        ([kind, k, v]) =>
          `INSERT INTO records VALUES('${kind}','${k}',${literal(v)},'${hash(JSON.stringify(v))}');`,
      )
      .join('')
  const DATABASE_URL = await schema(sql),
    DATA_DIR = dir + '/data'
  await mkdir(DATA_DIR)
  if (!DATABASE_URL) {
    const old = new DatabaseSync(DATA_DIR + '/os.sqlite')
    old.exec(sql)
    old.close()
  }
  const open = () => build({ DATA_DIR, DATABASE_URL, ENGINE: 'off', LOG_LEVEL: 'silent' })
  // As if the first start had ended after some accounts: no note that everything is done.
  let server = await open()
  await server.db.remove('meta', 'format')
  const [row] = await server.db.query("SELECT data,etag FROM records WHERE kind='account' AND k='konto5'")
  const again = people[5]
  await server.db.replace(['account', 'konto5', again], row.etag)
  await server.close()
  server = await open()
  t.after(() => server.close())
  for (const { ops, ...a } of people) {
    const r = await server.app.inject({
      url: '/api/v1/state',
      headers: { ...posts, cookie: 'bos=' + a.id + '.' + value },
    })
    assert.equal(r.statusCode, 200, r.body)
    const state = r.json<State>()
    assert.deepEqual(
      state.items.map((i) => [i.id, i.name, i.parent, i.rev, i.history.length, i.hash]),
      a.items.map((i) => [
        i.id,
        i.name,
        i.parent,
        i.rev,
        i.history.length,
        i.hash?.slice(0, 16) || undefined,
      ]),
    )
    assert.deepEqual([state.settings, state.storage, state.rev], [a.settings, a.storage, a.rev])
  }
  const core = await server.db.get<object>('account', 'konto7')
  assert.ok(JSON.stringify(core).length < 2000)
  assert.equal('ops' in core!, false)
})
