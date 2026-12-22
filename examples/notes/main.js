import { os } from './sdk.js'
const text = document.querySelector('textarea'),
  status = document.querySelector('footer')
const problems = {
  CANCELLED: 'Abgebrochen',
  CONFLICT: 'Neuere Fassung vorhanden. Deine liegt als Konfliktkopie in Dokumente.',
  DENIED: 'Keine Berechtigung',
  NO_FILES: 'Es gibt noch keine Textdateien.',
  OFFLINE: 'Keine Verbindung',
  QUOTA: 'Kein Speicherplatz mehr frei',
  REVOKED: 'Die Datei ist nicht mehr freigegeben.',
}
let file,
  revision,
  dirty = false
function run(task) {
  return async () => {
    try {
      await task()
    } catch (e) {
      status.textContent = problems[e.code] || 'Das hat nicht geklappt.'
    }
  }
}
function saved(f, version) {
  file = f
  revision = version
  void os.window.setTitle(f.name)
  void os.window.setDirty((dirty = false))
}
/** Whether the text may go: it is saved, or the user decides now. */
async function release() {
  if (!dirty) return true
  const dialog = document.querySelector('dialog')
  dialog.returnValue = ''
  dialog.showModal()
  await new Promise((done) => dialog.addEventListener('close', done, { once: true }))
  if (dialog.returnValue === 'save') await save()
  return dialog.returnValue === 'discard' || !dirty
}
async function open(f) {
  if (!(await release())) return
  const result = await os.files.readText(f.handle)
  text.value = result.text
  saved(f, result.revision)
  status.textContent = f.name
}
function keep() {
  dirty = true
  void os.draft.keep(() => JSON.stringify({ text: text.value, file, revision }))
}
async function restore() {
  const draft = JSON.parse(await os.draft.get())
  // Somebody was faster than the answer
  if (!draft || text.value) return
  ;({ file, revision } = draft)
  text.value = draft.text
  dirty = true
  status.textContent = 'Nicht gespeicherter Text wiederhergestellt'
  if (!file) return
  void os.window.setTitle(file.name)
  const now = await os.files.readText(file.handle).catch(() => (file = undefined))
  if (now && now.revision !== revision)
    status.textContent = 'Es gibt eine neuere Fassung. Speichern legt deine als Konfliktkopie ab.'
}
os.events.on('file', (f) => run(() => open(f))())
// On a phone this would bring up the keyboard
os.events.on('activate', () => {
  if (document.activeElement === document.body && matchMedia('(pointer: fine)').matches) text.focus()
})
text.oninput = keep
document.getElementById('open').onclick = run(async () =>
  open(await os.files.open({ extensions: ['.txt', '.md'] })),
)
async function saveAs() {
  const before = text.value,
    f = await os.files.saveAs(file?.name || 'Notiz.txt', before)
  const { revision } = await os.files.readText(f.handle)
  saved(f, revision)
  status.textContent = f.name
  // Typed while saving
  if (text.value !== before) keep()
}
document.getElementById('saveAs').onclick = run(saveAs)
async function save() {
  if (!file) return saveAs()
  const before = text.value,
    result = await os.files.writeText(file.handle, before, { ifRevision: revision })
  saved(file, result.revision)
  status.textContent = 'Gespeichert'
  if (text.value !== before) keep()
}
document.getElementById('save').onclick = run(save)
for (const button of document.querySelectorAll('dialog button'))
  button.onclick = () => button.closest('dialog').close(button.value)
void run(restore)()
