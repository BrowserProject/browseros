import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import {
  below,
  createItem,
  ext,
  folderPath,
  isMedia,
  mediaType,
  safeName,
  trashed,
  unique,
  validName,
} from '../packages/files/index.ts'
import type { Item } from '../packages/contracts/index.ts'
import { empty, german, press } from '../apps/system/calc.ts'
import { countLines, decodeText, encodeText } from '../apps/system/text.ts'
import { pack, unpack } from '../apps/system/zip.ts'

test('Dateinamen: Endungen, fremde Namen, Nummern und Grenzen', () => {
  assert.equal(ext('Foto.JPG'), '.jpg')
  assert.equal(ext('.gitignore'), '')
  assert.equal(ext('Archiv.tar.gz'), '.gz')
  assert.ok(isMedia('Lied.MP3') && !isMedia('Lied.txt') && !isMedia('mp3'))
  assert.equal(mediaType('Film.mov'), 'video/quicktime')
  assert.equal(safeName('Rechnung: 1/2 "neu"?.pdf'), 'Rechnung_ 1_2 _neu__.pdf')
  assert.equal(safeName('..'), 'Unbenannt')
  const long = safeName('🎉'.repeat(200) + '.txt')
  assert.ok(validName(long) && long.endsWith('🎉.txt'))
  encodeURIComponent(long) // throws if an emoji was cut in half
  assert.ok(!validName('   ') && !validName('a'.repeat(161)) && validName('a'.repeat(160)))
  const old = createItem('home', 'ä'.repeat(156) + '.txt', false, 'a')
  const next = unique([old], 'home', old.name)
  assert.ok(next.endsWith(' (2).txt') && next.length === 160)
})
test('Papierkorb und Unterordner in einem Durchgang, auch mit Kreisen', () => {
  const item = (id: string, parent: string, trash = false): Item => ({
    ...createItem(parent, id, true, id),
    trash,
  })
  const items = [item('c', 'b'), item('b', 'a', true), item('a', 'home'), item('d', 'a')]
  assert.deepEqual([...trashed(items)].sort(), ['b', 'c'])
  assert.deepEqual([...below(items, (i) => i.id === 'a')].sort(), ['a', 'b', 'c', 'd'])
  assert.deepEqual([...trashed([item('x', 'y'), item('y', 'x')])], [])
  assert.equal(folderPath(items, 'c'), 'a / b / c')
  assert.equal(folderPath(items, 'home'), 'Dieser PC')
})
test('Rechner', () => {
  const run = (keys: string) => german([...keys].reduce(press, empty).shown)
  for (const [keys, result] of [
    ['12+7=', '19'],
    ['.1+.2=', '0,3'],
    ['2+3×4=', '20'],
    ['5+−2=', '3'],
    ['5+=', '10'],
    ['200+10%=', '220'],
    ['200×10%=', '20'],
    ['50%+1=', '1,5'],
    ['9÷0=', 'Fehler'],
    ['9÷0=±', '0'],
    ['9÷0=4+1=', '5'],
    ['5±⌫', '0'],
    ['5±+2=', '−3'],
    ['12+3=⌫', '15'],
    ['1.5.2', '1,52'],
    ['0±5', '5'],
    ['12+C7', '7'],
    ['1234567890123456', '123456789012345'],
  ])
    assert.equal(run(keys), result, keys)
})
test('Text behält Zeilenenden und Kennung, erkennt alte Kodierungen und Binärdateien', async () => {
  const bytes = async (blob: Blob) => Buffer.from(await blob.arrayBuffer())
  const source = Buffer.from('\ufeffeins\r\nzwei\r\n')
  const win = decodeText(source)!
  assert.equal(win.text, 'eins\r\nzwei\r\n')
  assert.deepEqual(await bytes(encodeText('eins\nzwei\n', win)), source)
  assert.equal(decodeText(Buffer.from([0x47, 0x72, 0xfc, 0xdf, 0x65]))!.text, 'Grüße')
  assert.match(decodeText(Buffer.from([0xfc]))!.note!, /UTF-8/)
  assert.equal(decodeText(Buffer.from('\ufeffHä', 'utf16le'))!.text, 'Hä')
  assert.equal(decodeText(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0])), undefined)
  assert.equal(decodeText(Buffer.alloc(0))!.text, '')
  assert.equal(countLines(''), 1)
  assert.equal(countLines('a\nb\n'), 3)
})
test('ZIP: hin und zurück, fremde, beschädigte und bösartige Archive', async () => {
  const zip = pack()
  const files: [string, string][] = [
    ['Grüße 🎉.txt', 'Hallo '.repeat(5000)],
    ['leer.txt', ''],
    ['Bild.png', 'PK\x03\x04 kein Bild PK\x07\x08'],
  ]
  for (const [name, text] of files) await zip.add(name, new Blob([text]))
  const bytes = new Uint8Array(await zip.end().arrayBuffer())
  const own = unpack(bytes)
  assert.deepEqual(
    [...own.keys()],
    files.map((f) => f[0]),
  )
  for (const [name, text] of files) {
    assert.equal(await own.get(name)!.text(), text)
    assert.equal(strFromU8(unzipSync(bytes)[name]), text)
  }
  assert.equal(unpack(new Uint8Array(await pack().end().arrayBuffer())).size, 0)
  const make = (map: Record<string, Uint8Array>, level: 0 | 6 = 6) => new Uint8Array(zipSync(map, { level }))
  const foreign = unpack(make({ 'a.txt': strToU8('eins'), '__MACOSX/._a.txt': strToU8('x') }))
  assert.deepEqual([...foreign.keys()], ['a.txt'])
  const plain = make({ 'a.txt': strToU8('unverändert') }, 0)
  const at = Buffer.from(plain).indexOf('unver')
  const bent = plain.slice()
  bent[at] ^= 1
  assert.throws(() => unpack(bent), /beschädigt/)
  assert.throws(() => unpack(bytes.slice(0, bytes.length - 40)), /beschädigt/)
  const locked = plain.slice()
  locked[Buffer.from(plain).indexOf('PK\x01\x02') + 8] |= 1
  assert.throws(() => unpack(locked), /Passwort/)
  assert.throws(() => unpack(strToU8('Das ist Text und kein Archiv, wirklich nicht.')), /keine ZIP/)
  assert.throws(() => unpack(make({ 'Ordner/a.txt': strToU8('a') })), /ohne Unterordner/)
  assert.throws(() => unpack(make({ '../a.txt': strToU8('a') })), /ohne Unterordner/)
  const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [i + '.txt', strToU8('a')]))
  assert.throws(() => unpack(make(many)), /100 Dateien/)
  assert.throws(() => unpack(make({ 'a.bin': new Uint8Array(17 * 1024 * 1024) })), /größer als 16 MB/)
})
