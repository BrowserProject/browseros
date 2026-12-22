import { useEffect, useMemo, useRef, useState } from 'react'
import { useOS, type OS, type Props } from '../desktop/model.tsx'
import { maxFile, type Item } from '../../packages/contracts/index.ts'
import { formatSize, trashed } from '../../packages/files/index.ts'
import { begin, distinct, load, plain, report, write, writeAll } from './files.ts'
import type { Answer, Order } from './zip.worker.ts'
/** Packing and unpacking outside of the page. The worker ends with `stop` or the signal. */
export function zipper(signal?: AbortSignal) {
  const worker = new Worker(new URL('./zip.worker.ts', import.meta.url), { type: 'module' })
  // Whoever waits for an answer of a worker that has ended would wait forever
  let cancel = () => {}
  const stop = () => {
    worker.terminate()
    cancel()
  }
  signal?.addEventListener('abort', stop)
  return {
    stop,
    ask: <T,>(order: Order, progress?: (share: number) => void) =>
      new Promise<T>((resolve, reject) => {
        cancel = () => reject(Error('Abgebrochen'))
        if (signal?.aborted) return cancel()
        worker.onmessage = ({ data }: MessageEvent<Answer>) => {
          if ('progress' in data) progress?.(data.progress)
          else if ('error' in data) reject(Error(data.error))
          else resolve(data.result as T)
        }
        worker.onerror = () => reject(Error('Das Archiv konnte nicht verarbeitet werden.'))
        worker.postMessage(order)
      }),
  }
}
export async function pack(files: { name: string; data: Blob }[]) {
  const zip = zipper()
  try {
    for (const { name, data } of distinct(files)) await zip.ask({ add: data, name })
    return await zip.ask<Blob>({ end: true })
  } finally {
    zip.stop()
  }
}
export async function compress(os: OS, selection: Item[], parent: string) {
  const files = selection.filter((i) => !i.folder)
  if (files.reduce((n, i) => n + i.size, 0) > maxFile)
    return os.notify(
      'Die Auswahl ist für ein Archiv zu groß. Möglich sind zusammen ' + formatSize(maxFile) + '.',
    )
  if (files.length > 100) return os.notify('Ein Archiv kann höchstens 100 Dateien enthalten.')
  const control = new AbortController(),
    done = begin(control),
    zip = zipper(control.signal)
  try {
    for (const { name, item } of distinct(files.map((item) => ({ name: item.name, item }))))
      await zip.ask({ add: await load(item, control.signal), name })
    const r = await write(
      os,
      { type: 'write', parent, name: 'Archiv.zip' },
      await zip.ask<Blob>({ end: true }),
    )
    if (r.queued) os.notify('Das Archiv wird bei Verbindung gespeichert.')
  } catch (e) {
    if (!control.signal.aborted) os.notify(plain(e))
  } finally {
    zip.stop()
    done()
  }
}
export function Archive({ p }: Props) {
  const os = useOS(),
    { items } = os.state
  const [entries, set] = useState<Map<string, Blob>>(),
    [error, fail] = useState(''),
    [share, progress] = useState(0),
    [done, extracting] = useState<number>()
  const file = items.find((i) => i.id === p.file)
  const cancel = useRef<AbortController>(null)
  const gone = useMemo(() => (p.file ? trashed(items) : undefined), [items, p.file])
  useEffect(() => {
    if (file) os.patch(p.pid, { title: file.name + ' – ZIP-Archiv' })
  }, [file?.name])
  useEffect(() => () => cancel.current?.abort(), [])
  useEffect(() => {
    if (!file) return
    const control = new AbortController()
    set(undefined)
    fail('')
    progress(0)
    void (async () => {
      const blob = await load(file, control.signal)
      if (control.signal.aborted) return
      const zip = zipper(control.signal)
      try {
        set(await zip.ask<Map<string, Blob>>({ unpack: blob }, progress))
      } finally {
        zip.stop()
      }
    })().catch((e) => {
      if (!control.signal.aborted) fail(plain(e))
    })
    return () => control.abort()
  }, [file?.id, file?.rev])
  async function extract(file: Item, entries: Map<string, Blob>) {
    const control = (cancel.current = new AbortController()),
      done = begin(control)
    extracting(0)
    try {
      const target = gone?.has(file.id) ? 'documents' : file.parent
      const { id } = await os.act({
        type: 'create',
        name: file.name.replace(/\.zip$/i, '') || 'Dateien',
        parent: target,
        folder: true,
      })
      const files = [...entries].map(([name, data]) => ({ name, data }))
      const failed = await writeAll(os, id!, files, extracting, control.signal)
      if (control.signal.aborted) return
      os.launch({ app: 'explorer', folder: id })
      await report(os, 'Nicht entpackt:', failed)
    } catch (e) {
      os.notify(plain(e))
    } finally {
      done()
      extracting(undefined)
    }
  }
  if (!file)
    return (
      <div className="scroll pad fill">
        <h2>ZIP-Archiv</h2>
        {p.file && <p role="alert">Das Archiv ist nicht mehr vorhanden.</p>}
        <p>
          Markiere Dateien im Explorer und wähle im Kontextmenü „Als ZIP komprimieren“. Öffne eine ZIP-Datei,
          um sie zu entpacken.
        </p>
        <button className="primary" onClick={() => os.launch('explorer')}>
          Explorer öffnen
        </button>
      </div>
    )
  return (
    <div className="scroll pad fill" aria-busy={!entries && !error}>
      <h2 className="wrap">{file.name}</h2>
      {error ? (
        <p role="alert">{error}</p>
      ) : !entries ? (
        <p role="status">
          Wird gelesen …
          <progress aria-label="Fortschritt" value={share} />
        </p>
      ) : (
        <>
          <div className="row">
            <button
              className="primary"
              disabled={!entries.size || done !== undefined}
              onClick={() => extract(file, entries)}
            >
              Alle extrahieren
            </button>
            {done !== undefined && (
              <span role="status">
                {done} von {entries.size}
                <progress aria-label="Fortschritt" value={done} max={entries.size} />
              </span>
            )}
          </div>
          {!entries.size && <p>Das Archiv ist leer.</p>}
          {[...entries].map(([name, data]) => (
            <div className="row card" key={name}>
              <span className="grow">{name}</span>
              {formatSize(data.size)}
            </div>
          ))}
        </>
      )}
    </div>
  )
}
