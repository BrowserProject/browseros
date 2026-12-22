// Compresses the static build once, so that the server does not spend time on it per request.
import { readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, gzipSync, constants } from 'node:zlib'
const root = process.argv[2]
let plain = 0,
  packed = 0
for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue
  const path = join(entry.parentPath, entry.name)
  if (/\.(br|gz)$/.test(path)) rmSync(path)
  else if (/\.(js|mjs|css|html|svg|json|webmanifest|txt|wasm)$/.test(path)) {
    const bytes = readFileSync(path)
    if (bytes.length < 1024) continue
    const br = brotliCompressSync(bytes, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length },
    })
    writeFileSync(path + '.br', br)
    writeFileSync(path + '.gz', gzipSync(bytes, { level: 9 }))
    plain += bytes.length
    packed += br.length
  }
}
console.log('Brotli:', plain, '→', packed, 'Bytes')
