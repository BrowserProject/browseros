// Server and package reviewer as two files without node_modules, for the image (docker compose) only.
import { build } from 'rolldown'
import { readFileSync, writeFileSync } from 'node:fs'
import { licenses } from './licenses.ts'
const options = (input, file) => ({
  input,
  platform: 'node',
  // Optional native parts that are not installed.
  external: [
    'pg-native',
    'bufferutil',
    'utf-8-validate',
    '@aws-sdk/signature-v4a',
    '@aws-sdk/signature-v4-crt',
  ],
  output: { file, format: 'esm', codeSplitting: false },
})
const built = [
  await build(options('apps/api/start.ts', 'dist/server/start.js')),
  await build(options('apps/reviewer/inspect.mjs', 'dist/server/inspect.mjs')),
]
writeFileSync(
  'dist/server/licenses.txt',
  licenses(built.flatMap((b) => b.output.flatMap((file) => ('moduleIds' in file ? file.moduleIds : [])))),
)
for (const file of ['start.js', 'inspect.mjs'])
  console.log(file, readFileSync('dist/server/' + file).length, 'Bytes')
