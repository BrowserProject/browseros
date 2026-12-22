import { send } from './host.js'
// Brings the engine into the HTTP cache before the first start, one file after the other.
const base = document.documentElement.dataset.engine
async function load(name) {
  const response = await fetch(base + name, { priority: 'low' })
  if (!response.ok) throw Error(name)
  const reader = response.body.getReader()
  while (!(await reader.read()).done);
}
try {
  if (localStorage.getItem('preloaded') !== base) {
    const { files } = await (await fetch(base + 'manifest.json')).json()
    for (const name of Object.keys(files).filter((n) => /^engine\.[\w.-]+$/.test(n))) await load(name)
    localStorage.setItem('preloaded', base)
  }
  send('preloaded', { cold: localStorage.getItem('warm') !== base + navigator.userAgent })
} catch {
  send('failed')
}
