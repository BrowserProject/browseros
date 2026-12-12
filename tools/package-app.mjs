import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { zipSync } from 'fflate'
import { inspect } from '../apps/api/store.ts'
const [input, output] = process.argv.slice(2)
if (!input || !output?.endsWith('.bosapp')) throw Error('npm run app:pack -- <Ordner> <Datei.bosapp>')
const source = resolve(input),
  files = Object.create(null)
for (const file of readdirSync(source, { recursive: true, withFileTypes: true })) {
  if (file.isDirectory()) continue
  if (!file.isFile()) throw Error('Keine symbolischen Links')
  const path = join(file.parentPath, file.name)
  const key = relative(source, path).split(sep).join('/')
  files[key] = readFileSync(path)
}
files['sdk.js'] ??= readFileSync('packages/sdk/index.js')
const bytes = Buffer.from(zipSync(files, { mtime: new Date(2020, 0, 1) }))
if (bytes.length >= 5242880) throw Error('Archiv muss kleiner als 5 MiB sein')
const { manifest } = await inspect(bytes)
writeFileSync(output, bytes, { flag: 'wx' })
console.log(manifest.name, manifest.version, '→', output)
