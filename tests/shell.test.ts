import test from 'node:test'
import assert from 'node:assert/strict'
import {
  dock,
  edge,
  focus,
  layout,
  placed,
  resize,
  resume,
  snap,
  spawn,
  undock,
} from '../packages/core/index.ts'
const s = { w: 1000, h: 800 }
test('Fokus lässt alle Fenster unverändert, die schon sichtbar sind', () => {
  const a = spawn({ app: 'editor' }, s, 0, 400, 300),
    b = spawn({ app: 'calc' }, s, 1, 400, 300)
  const list = [a, b]
  assert.equal(focus(list, b.pid), list)
  assert.deepEqual(focus(list, a.pid), [b, a])
  assert.equal(focus(list, a.pid)[1], a)
  assert.equal(focus([{ ...a, min: true }], a.pid)[0].min, false)
})
test('Maximierte Fenster behalten beim Speichern ihre eigene Größe', () => {
  const p = { ...spawn({ app: 'editor' }, s, 0, 400, 300), ...snap('max', s), max: true }
  const [back] = resume(layout([{ ...p, restore: { x: 100, y: 80, w: 400, h: 300 } }], s), s)
  assert.deepEqual(back.restore, { x: 100, y: 80, w: 400, h: 300 })
  assert.equal(back.w, 1000)
  assert.equal(back.max, true)
})
test('Größe ändern hält Mindestmaß, Gegenkante und Rand ein', () => {
  const b = { x: 100, y: 100, w: 500, h: 400 }
  assert.deepEqual(resize(b, 'se', 50, 20, s), { x: 100, y: 100, w: 550, h: 420 })
  assert.deepEqual(resize(b, 'nw', 900, 900, s), { x: 300, y: 300, w: 300, h: 200 })
  assert.deepEqual(resize(b, 'e', 9000, 0, s), { x: 100, y: 100, w: 900, h: 400 })
  assert.deepEqual(resize(b, 'w', -9000, 0, s), { x: 0, y: 100, w: 600, h: 400 })
  assert.equal(edge(5, 30, s), 'lefttop')
  assert.equal(edge(500, 3, s), 'max')
  assert.equal(edge(500, 300, s), '')
})
test('Auf kleinem Bildschirm verliert kein Fenster seine Größe', () => {
  const small = { w: 500, h: 400 },
    p = { ...spawn({ app: 'editor' }, s, 0, 700, 600), draft: 'k', workspace: 1 }
  assert.deepEqual(placed(p, small), { x: 0, y: 0, ...small })
  assert.deepEqual(placed(p, s), { x: 150, y: 100, w: 700, h: 600 })
  assert.equal(placed(p, s), placed(p, { ...s }))
  const right = { ...p, ...dock(p, 'right', s) }
  assert.deepEqual(placed(right, small), { x: 250, y: 0, w: 250, h: 400 })
  const [back] = resume(layout([right], s, true), s)
  assert.deepEqual([back.side, back.draft, back.workspace, back.x], ['right', 'k', 1, 500])
  assert.deepEqual(placed({ ...back, ...undock(back) }, s), { x: 150, y: 100, w: 700, h: 600 })
  // A workspace goes to the account and other devices
  const [shared] = layout([right], s)
  assert.deepEqual([shared.x, shared.w], [0.5, 0.5])
  assert.ok(!('draft' in shared) && !('side' in shared))
})
