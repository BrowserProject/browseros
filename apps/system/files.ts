import type { OS } from '../desktop/model.tsx'
import { ApiError, change, Queued, root } from '../../packages/sync/index.ts'
import { maxFile, type Action, type Item, type Result } from '../../packages/contracts/index.ts'
import { ext, formatSize, free, safeName, validName } from '../../packages/files/index.ts'
export const coarse = () => matchMedia('(pointer: coarse)').matches
/** With the content in the address: after a restored backup the same revision may stand for something else. */
export const fileUrl = (i: Item) => root + 'file/' + i.id + '?rev=' + i.rev + (i.hash ? '&v=' + i.hash : '')
/** Browser errors are English and technical, the ones of the API and this code are for people. */
export function plain(e: unknown) {
  if (e instanceof ApiError) return e.message || 'Der Server hat die Aktion abgelehnt.'
  const { name, message = '' } = (e || {}) as Error
  if (name === 'NetworkError' || (e instanceof TypeError && /fetch|network|load/i.test(message)))
    return 'Keine Verbindung zum Server.'
  if (name === 'TimeoutError') return 'Der Server antwortet nicht.'
  if (name === 'QuotaExceededError') return 'Der Speicher dieses Browsers ist voll.'
  // This code throws plain errors with a text for people, the browser has names for its own
  if (name === 'Error' && message) return message
  console.error(e)
  return 'Das hat nicht geklappt. Versuche es erneut.'
}
/** Whether an error comes from this code and not from an extension or another script in the page. */
export const ours = (e: unknown) =>
  e instanceof Error && (!e.stack || e.stack.includes(location.origin + '/assets/'))
/** `ms` or until the signal comes. */
const rest = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', () => (clearTimeout(timer), done()), { once: true })
  })
/** Repeats a request the server refused because of its rate limit, when the server says so. */
export async function patient<T>(
  task: () => Promise<T>,
  signal?: AbortSignal,
  pause: () => void = () => {},
): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await task()
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 429) || n > 14 || signal?.aborted) throw e
      pause()
      await rest(((e.wait ?? 5) + Math.random() * 2) * 1000, signal)
      if (signal?.aborted) throw e
    }
  }
}
const request = (i: Item, signal?: AbortSignal) =>
  patient(async () => {
    const res = await fetch(fileUrl(i), { signal })
    if (res.ok) return res
    throw new ApiError(
      res.status === 404
        ? '„' + i.name + '“ ist nicht mehr vorhanden.'
        : res.status === 401
          ? 'Die Sitzung ist abgelaufen. Bitte neu anmelden.'
          : '„' + i.name + '“ konnte nicht geladen werden.',
      res.status,
    )
  }, signal)
export const load = async (i: Item, signal?: AbortSignal) => (await request(i, signal)).blob()
/** Without the way through a blob, which takes WebKit longer than the download. */
export const loadBytes = async (i: Item, signal?: AbortSignal) =>
  new Uint8Array(await (await request(i, signal)).arrayBuffer())
/**
 * Writes one document. Offline it stays in the queue and `queued` is its key there. `replaces` is the key of
 * an older queued write of the same document: sending both would turn the second one into a conflict copy.
 */
export async function write(
  os: OS,
  cmd: Action,
  body: Blob,
  replaces?: string,
): Promise<Result & { queued?: string }> {
  if (body.size > maxFile) throw Error('Die Datei ist größer als ' + formatSize(maxFile) + '.')
  try {
    return await os.act(cmd, body, { replaces })
  } catch (e) {
    if (e instanceof Queued) return { queued: e.key }
    if (e instanceof ApiError) throw e
    throw Error('Keine Verbindung zum Server. Der Inhalt ist nur in diesem Fenster vorhanden.')
  }
}
// Work that a reload would cut off, each with what ends it
const jobs = new Set<AbortController>()
let requests = new AbortController()
export const working = () => jobs.size > 0
/** Counts as running work until the returned function is called. */
export function begin(control: AbortController) {
  jobs.add(control)
  return () => void jobs.delete(control)
}
/** Ends all of it, also the file that is on its way, and waits until it is over. */
export async function halt() {
  for (const control of jobs) control.abort()
  requests.abort()
  requests = new AbortController()
  for (let n = 0; jobs.size && n < 100; n++) await rest(50)
}
/** Files of a drop. Browsers list folders as files that nobody can read. */
export function dropped(data: DataTransfer) {
  const files = Array.from(data.files),
    folders = new Set(
      Array.from(data.items || [], (i) => i.webkitGetAsEntry?.())
        .filter((e) => e?.isDirectory)
        .map((e) => e!.name),
    )
  return { files: files.filter((f) => !folders.has(f.name)), folders: [...folders] }
}
/** What was dragged inside of the desktop: several files at once if the one under the pointer was selected. */
export function draggedIds(data: DataTransfer): string[] {
  try {
    return JSON.parse(data.getData('items') || '[]')
  } catch {
    return []
  }
}
/** `waits`: the server takes no more for the moment. */
export type Progress = (done: number, all: number, waits?: boolean) => void
/**
 * Many writes, one after the other so that a phone never holds more than one file in memory. Goes on after a
 * failure and returns what failed. After the signal the file that is on its way still arrives.
 */
export async function writeAll(
  os: OS,
  parent: string,
  files: { name: string; data: Blob }[],
  progress: Progress = () => {},
  signal?: AbortSignal,
) {
  const failed: string[] = []
  let later = 0,
    shown = Date.now()
  for (const [n, { name, data }] of files.entries()) {
    progress(n, files.length)
    if (signal?.aborted) break
    const cmd = { type: 'write', parent, name: safeName(name) }
    try {
      if (data.size > maxFile) throw new ApiError('größer als ' + formatSize(maxFile), 413)
      await patient(
        () => change(os.state.id, cmd, data, { wait: true, signal: requests.signal }),
        signal,
        () => progress(n, files.length, true),
      )
    } catch (e) {
      if (e instanceof Queued) later++
      // Waited in vain
      else if (signal?.aborted) break
      else failed.push(name + ' · ' + plain(e))
    }
    // What has arrived shows up while the rest is on its way
    if (Date.now() - shown > 3000) {
      shown = Date.now()
      void os.refresh().catch(() => {})
    }
  }
  progress(files.length, files.length)
  await os.refresh().catch(() => {})
  if (later)
    os.notify(
      (later === 1 ? 'Eine Datei wird' : later + ' Dateien werden') +
        ' gesendet, sobald wieder Verbindung besteht.',
      true,
    )
  return failed
}
export async function report(os: OS, title: string, failed: string[]) {
  if (failed.length === 1) os.notify(title + ' ' + failed[0])
  else if (failed.length)
    await os.ask({
      title,
      message:
        failed.slice(0, 20).join('\n') +
        (failed.length > 20 ? '\nund ' + (failed.length - 20) + ' weitere' : ''),
    })
}
/** Asks until the name is allowed. A refused one stays in the field. */
export async function askName(os: OS, title: string, input: string, ok: string, note?: string) {
  let message = note
  const end = ext(input)
  for (;;) {
    let name = await os.ask({ title, input, ok, message })
    // The ending stays in the field: whoever types it once more does not want it twice
    if (
      end &&
      name
        ?.trim()
        .toLowerCase()
        .endsWith(end + end)
    )
      name = name.trim().slice(0, -end.length)
    if (name === null || validName(name.trim())) return name?.trim() || null
    input = name
    message = 'Der Name darf höchstens 160 Zeichen und keines dieser Zeichen enthalten: / \\ : * ? " < > |'
  }
}
/** Distinct names for files from several folders that end up in one. */
export function distinct<T extends { name: string }>(files: T[]) {
  const taken = new Set<string>()
  return files.map((f) => {
    const name = free(taken, f.name)
    taken.add(name.toLowerCase())
    return { ...f, name }
  })
}
