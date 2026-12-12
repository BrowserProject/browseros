import { os } from './sdk.js'
const text = document.querySelector('textarea'),
  status = document.querySelector('footer')
let file, revision
function run(task) {
  return async () => {
    try {
      await task()
    } catch (e) {
      status.textContent = e.message
    }
  }
}
async function open(f) {
  const result = await os.files.readText(f.handle)
  text.value = result.text
  file = f
  revision = result.revision
  status.textContent = f.name
  await os.window.setTitle(f.name)
  await os.window.setDirty(false)
}
os.events.on('file', (f) => run(() => open(f))())
text.oninput = () => os.window.setDirty(true)
document.getElementById('open').onclick = run(async () =>
  open(await os.files.open({ extensions: ['.txt', '.md'] })),
)
async function saveAs() {
  const f = await os.files.saveAs(file?.name || 'Notiz.txt', text.value)
  await open(f)
}
document.getElementById('saveAs').onclick = run(saveAs)
document.getElementById('save').onclick = run(async () => {
  if (!file) return saveAs()
  const result = await os.files.writeText(file.handle, text.value, { ifRevision: revision })
  revision = result.revision
  status.textContent = 'Gespeichert'
  await os.window.setDirty(false)
})
