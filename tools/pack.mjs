import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { zipSync } from 'fflate'
mkdirSync('dist', { recursive: true })
const files = {
  'manifest.json': readFileSync('docs/spec/notes.manifest.json'),
  'sdk.js': readFileSync('packages/sdk/index.js'),
}
for (const name of ['index.html', 'style.css', 'main.js', 'assets/notes.png'])
  files[name] = readFileSync('examples/notes/' + name)
writeFileSync('dist/notes.bosapp', zipSync(files, { mtime: new Date(2020, 0, 1) }))
