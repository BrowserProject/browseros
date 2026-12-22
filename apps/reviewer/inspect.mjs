import { readFileSync } from 'node:fs'
import { fromBuffer } from 'yauzl'
import validator from 'json-dup-key-validator'
import Ajv from 'ajv/dist/2020.js'
import { promisify } from 'node:util'
const schema = JSON.parse(readFileSync('docs/spec/app-manifest.v1.schema.json'))
const validate = new Ajv({ strict: false }).compile(schema)
function requireValid(ok, reason) {
  if (!ok) throw Error(reason)
}
async function inspect(bytes) {
  const zip = await promisify(fromBuffer)(bytes, { lazyEntries: true, strictFileNames: true })
  requireValid(zip.entryCount <= 256, 'Zu viele Einträge')
  let total = 0
  const seen = new Set(),
    files = Object.create(null)
  for (;;) {
    const entry = await new Promise((resolve, reject) => {
      const clean = () => {
        zip.off('error', error)
        zip.off('entry', next)
        zip.off('end', next)
      }
      function error(e) {
        clean()
        reject(e)
      }
      function next(e) {
        clean()
        resolve(e)
      }
      zip.once('error', error).once('entry', next).once('end', next)
      zip.readEntry()
    })
    if (!entry) break
    const path = entry.fileName
    requireValid(
      /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:js|mjs|json|html|css|png|jpg|webp|woff2|wasm)$/.test(path) &&
        path.length <= 180,
      'Ungültiger Paketpfad',
    )
    const type = (entry.externalFileAttributes >>> 16) & 0xf000
    requireValid(
      !seen.has(path.toLowerCase()) && (!type || type === 0x8000) && !entry.isEncrypted(),
      'Ungültiger oder doppelter Eintrag',
    )
    seen.add(path.toLowerCase())
    total += entry.uncompressedSize
    requireValid(total <= 12 * 1024 * 1024, 'Paket zu groß')
    const stream = await promisify(zip.openReadStream.bind(zip))(entry),
      chunks = []
    for await (const c of stream) chunks.push(c)
    files[path] = Buffer.concat(chunks).toString('base64')
  }
  requireValid(files['manifest.json'], 'Manifest fehlt')
  const raw = Buffer.from(files['manifest.json'], 'base64').toString()
  requireValid(!validator.validate(raw, false), 'Ungültiges JSON')
  const manifest = JSON.parse(raw)
  requireValid(
    validate(manifest) && manifest.api.minMinor === 0 && manifest.version.length <= 32,
    'Manifest oder API-Version ungültig',
  )
  requireValid(files[manifest.entry] && files[manifest.icon], 'Einstieg oder Icon fehlt')
  const png = Buffer.from(files[manifest.icon], 'base64')
  requireValid(
    png.length < 512000 &&
      png.length >= 24 &&
      png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      png.readUInt32BE(16) <= 1024 &&
      png.readUInt32BE(20) <= 1024,
    'Ungültiges PNG',
  )
  return { manifest, files }
}
// The answer goes to stdout, also a refusal. Whatever Node.js itself writes to stderr is not part of it.
let answer
try {
  answer = await inspect(readFileSync(0))
} catch (e) {
  answer = { refused: String(e.message).slice(0, 160) }
}
process.stdout.write(JSON.stringify(answer))
