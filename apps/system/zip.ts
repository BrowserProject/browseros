import { deflateSync, Inflate } from 'fflate'
import { maxFile } from '../../packages/contracts/index.ts'
import { validName, isImage, isMedia, ext } from '../../packages/files/index.ts'
// Reads by the central directory: the streaming reader of fflate guesses where an entry ends, checks no
// checksum and says nothing if the end of the archive is missing.
const broken = 'Das Archiv ist beschädigt.',
  utf8 = 0x800
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1
  return n
})
function crc(data: Uint8Array, sum = -1) {
  for (let i = 0; i < data.length; i++) sum = (sum >>> 8) ^ table[(sum ^ data[i]) & 255]
  return sum
}
function decode(raw: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw)
  } catch {
    return new TextDecoder('windows-1252').decode(raw)
  }
}
export function unpack(bytes: Uint8Array<ArrayBuffer>, progress: (share: number) => void = () => {}) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    entries = new Map<string, Blob>()
  let end = bytes.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw Error(bytes[0] === 0x50 && bytes[1] === 0x4b ? broken : 'Das ist keine ZIP-Datei.')
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true),
    total = 0
  for (let n = 0; n < count; n++) {
    if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) throw Error(broken)
    const short = (o: number) => view.getUint16(at + o, true),
      long = (o: number) => view.getUint32(at + o, true)
    const sum = long(16),
      packed = long(20),
      size = long(24),
      head = long(42),
      method = short(10)
    const name = decode(bytes.subarray(at + 46, at + 46 + short(28)))
    if (short(8) & 1) throw Error('Archive mit Passwort werden nicht unterstützt.')
    at += 46 + short(28) + short(30) + short(32)
    // Resource forks that macOS adds
    if (name.startsWith('__MACOSX/')) continue
    if (!validName(name) || entries.has(name) || entries.size >= 100)
      throw Error('Nur ZIPs mit bis zu 100 Dateien ohne Unterordner werden unterstützt.')
    if (head + 30 > end || view.getUint32(head, true) !== 0x04034b50) throw Error(broken)
    const from = head + 30 + view.getUint16(head + 26, true) + view.getUint16(head + 28, true)
    if (from + packed > end) throw Error(broken)
    const parts: Uint8Array<ArrayBuffer>[] = []
    let check = -1,
      length = 0,
      large = false
    const take = (chunk: Uint8Array) => {
      check = crc(chunk, check)
      length += chunk.length
      total += chunk.length
      large = total > maxFile
      // fflate reuses its buffer
      if (!large) parts.push(new Uint8Array(chunk))
    }
    const data = bytes.subarray(from, from + packed)
    if (method === 0) take(data)
    else if (method !== 8) throw Error('Die Kompression dieses Archivs wird nicht unterstützt.')
    else
      try {
        const inflate = new Inflate(take)
        // Small steps keep the output of a decompression bomb small until the size check runs
        for (let k = 0, step = 4096; (k === 0 || k < packed) && !large; k += step)
          inflate.push(data.subarray(k, k + step), k + step >= packed)
      } catch {
        throw Error(broken)
      }
    if (large) throw Error('Entpackt sind die Dateien größer als 16 MB.')
    if ((check ^ -1) >>> 0 !== sum || length !== size) throw Error(broken)
    entries.set(name, new Blob(parts))
    progress((n + 1) / count)
  }
  return entries
}
/** Files are added one after another, so only one of them has to be in memory. */
export function pack() {
  const parts: Blob[] = [],
    index: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  function header(signature: number, length: number, fields: [number, number, number][]) {
    const h = new Uint8Array(length),
      view = new DataView(h.buffer)
    view.setUint32(0, signature, true)
    for (const [at, size, value] of fields)
      if (size === 2) view.setUint16(at, value, true)
      else view.setUint32(at, value, true)
    return h
  }
  return {
    async add(path: string, blob: Blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer()),
        name = new TextEncoder().encode(path)
      const dense = isImage(path) || isMedia(path) || ['.zip', '.bosapp'].includes(ext(path))
      const small = dense ? bytes : new Uint8Array(deflateSync(bytes))
      const deflated = small.length < bytes.length,
        data = deflated ? small : bytes
      const now = new Date()
      const common = (at: number): [number, number, number][] => [
        [at, 2, 20],
        [at + 2, 2, utf8],
        [at + 4, 2, deflated ? 8 : 0],
        [at + 6, 2, (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)],
        [at + 8, 2, ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()],
        [at + 10, 4, (crc(bytes) ^ -1) >>> 0],
        [at + 14, 4, data.length],
        [at + 18, 4, bytes.length],
        [at + 22, 2, name.length],
      ]
      parts.push(new Blob([header(0x04034b50, 30, common(4)), name, data]))
      index.push(header(0x02014b50, 46, [[4, 2, 20], ...common(6), [42, 4, offset]]), name)
      offset += 30 + name.length + data.length
    },
    end() {
      const directory = new Blob(index),
        count = index.length / 2
      const end = header(0x06054b50, 22, [
        [8, 2, count],
        [10, 2, count],
        [12, 4, directory.size],
        [16, 4, offset],
      ])
      return new Blob([...parts, directory, end], { type: 'application/zip' })
    },
  }
}
