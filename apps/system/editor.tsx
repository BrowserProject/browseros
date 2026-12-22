import { useEffect, useRef, useState } from 'react'
import { Save, FolderOpen, FilePlus, WrapText } from 'lucide-react'
import { useOS, type Props } from '../desktop/model.tsx'
import { ext, folderPath, isImage, isMedia, trashed } from '../../packages/files/index.ts'
import type { Item } from '../../packages/contracts/index.ts'
import { askName, coarse, fileUrl, loadBytes, plain, write } from './files.ts'
import { countLines, decodeText, encodeText } from './text.ts'
import type { BigText } from './bigtext.ts'
// From here on a key takes a textarea longer than a frame on a slow device
const big = 200000
/** The version in the field. `queued` is an offline write of it, `hash` its content on the server later on. */
type Base = {
  id?: string
  rev?: number
  name?: string
  parent?: string
  queued?: string
  hash?: string
  crlf: boolean
  bom: boolean
}
const isText = (i: Item) =>
  !i.folder && !isImage(i.name) && !isMedia(i.name) && !['.zip', '.bosapp', '.pdf'].includes(ext(i.name))
async function digest(blob: Blob) {
  const sum = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, '0')).join('')
}
const holds = (i: Item, sum?: string) => !!i.hash && !!sum?.startsWith(i.hash)
export function Editor({ p }: Props) {
  const os = useOS(),
    { items } = os.state,
    file = items.find((i) => i.id === p.file)
  const area = useRef<HTMLTextAreaElement>(null),
    host = useRef<HTMLDivElement>(null),
    large = useRef<BigText>(null),
    base = useRef<Base>({ crlf: false, bom: false }),
    // Counts edits, so that a save knows whether something was typed meanwhile
    edits = useRef(0),
    counter = useRef(0)
  const [wrap, toggle] = useState(true),
    [phase, enter] = useState<'ready' | 'loading' | 'failed' | 'binary'>(
      file || p.draft ? 'loading' : 'ready',
    ),
    // Text from before a reload comes instead of the file
    [restoring, restored] = useState(!!p.draft),
    [error, fail] = useState(''),
    [note, tell] = useState(''),
    [newer, warn] = useState(false),
    [queued, wait] = useState(false),
    [saving, save] = useState(false),
    [attempt, retry] = useState(0),
    [size, measure] = useState({ lines: 1, chars: 0 }),
    [isLarge, grow] = useState(false)
  const lost = !!p.file && !file && !base.current.id
  // The text lives in the field and not in a state: with 1 MB every key would copy and compare all of it
  const count = () => {
    clearTimeout(counter.current)
    if (large.current) return measure(large.current.size())
    const text = area.current?.value || ''
    measure({ lines: countLines(text), chars: text.length })
  }
  const live = useRef(p)
  live.current = p
  const keep = () =>
    os.keep(p.pid, () => {
      const text = large.current?.text() ?? area.current?.value
      return text === undefined ? undefined : { text, rest: base.current }
    })
  function edited() {
    edits.current++
    clearTimeout(counter.current)
    counter.current = window.setTimeout(count, 300)
    keep()
  }
  async function show(text: string, signal: AbortSignal) {
    if (text.length > big && !large.current) {
      const { bigText } = await import('./bigtext.ts')
      if (signal.aborted) return
      large.current = bigText(host.current!, wrap, edited)
    }
    if (large.current) large.current.load(text)
    else {
      area.current!.value = text
      area.current!.setSelectionRange(0, 0)
    }
    grow(!!large.current)
    count()
  }
  const focus = () => (large.current || area.current)?.focus()
  useEffect(
    () => () => {
      clearTimeout(counter.current)
      large.current?.end()
      large.current = null
    },
    [],
  )
  function adopt(i: Item) {
    base.current = { ...base.current, id: i.id, rev: i.rev, queued: undefined, hash: undefined }
    if (live.current.dirty) keep()
    wait(false)
    warn(false)
  }
  useEffect(() => {
    if (!restoring) return
    const control = new AbortController(),
      { signal } = control
    enter('loading')
    os.draft(p.pid)
      .then(async (draft) => {
        if (signal.aborted) return
        if (draft) {
          base.current = draft.rest as Base
          wait(!!base.current.queued)
          await show(draft.text, signal)
          tell('Nicht gespeicherter Text wiederhergestellt')
        } else os.patch(p.pid, { dirty: false })
        if (signal.aborted) return
        enter('ready')
        restored(false)
      })
      .catch(() => {
        if (signal.aborted) return
        fail('Der nicht gespeicherte Text ließ sich nicht laden.')
        enter('failed')
      })
    return () => control.abort()
  }, [attempt])
  useEffect(() => {
    if (restoring) return
    const b = base.current
    if (!file) {
      // A new document that was saved offline has reached the server by now
      const sent = b.queued && items.find((i) => holds(i, b.hash) && i.parent === b.parent)
      if (sent) {
        adopt(sent)
        os.patch(p.pid, { file: sent.id })
      }
      return
    }
    if (b.id === file.id && b.rev! >= file.rev && phase !== 'failed') return
    if (b.id === file.id && holds(file, b.hash)) return adopt(file)
    if (p.dirty) return warn(b.id === file.id)
    const control = new AbortController()
    enter('loading')
    loadBytes(file, control.signal)
      .then(async (bytes) => {
        if (control.signal.aborted) return
        const found = decodeText(bytes)
        warn(false)
        wait(false)
        if (!found) return enter('binary')
        base.current = { id: file.id, rev: file.rev, crlf: found.crlf, bom: found.bom }
        tell(found.note || '')
        await show(found.text, control.signal)
        if (!control.signal.aborted) enter('ready')
      })
      .catch((e) => {
        if (control.signal.aborted) return
        fail(plain(e))
        enter('failed')
      })
    return () => control.abort()
  }, [file?.id, file?.rev, p.dirty, attempt, restoring, queued && items])
  useEffect(() => {
    os.patch(p.pid, { title: (file?.name || base.current.name || 'Unbenannt') + ' – Editor' })
  }, [file?.name, queued])
  async function persist(as = false) {
    if (saving || phase !== 'ready') return
    save(true)
    const b = base.current
    try {
      const old = file || (b.queued ? b : undefined)
      const parent = old?.parent && !trashed(items).has(old.parent) ? old.parent : 'documents'
      const name =
        !old || as
          ? await askName(
              os,
              'Speichern unter',
              old?.name || 'Dokument.txt',
              'Speichern',
              'Zielordner · ' + folderPath(items, parent),
            )
          : old.name
      if (!name) return
      const before = edits.current,
        blob = encodeText(large.current?.text() ?? area.current!.value, b)
      const r = await write(
        os,
        // Deleted elsewhere in the meantime: a new document
        { type: 'write', name, parent, ...(!as && file && { id: b.id, rev: b.rev }) },
        blob,
        as ? undefined : b.queued,
      )
      const dirty = edits.current !== before
      tell('')
      if (r.queued) {
        base.current = { ...b, name, parent, queued: r.queued, hash: await digest(blob) }
        if (as) base.current.id = base.current.rev = undefined
        wait(true)
        os.patch(p.pid, { dirty, ...(as ? { file: undefined } : {}) })
        if (dirty) keep()
      } else {
        base.current = { id: r.id, rev: r.rev, crlf: b.crlf, bom: b.bom }
        wait(false)
        warn(false)
        os.patch(p.pid, { file: r.id, dirty })
        if (dirty) keep()
      }
    } catch (e) {
      os.notify('Nicht gespeichert: ' + plain(e))
      tell('Nicht gespeichert: ' + plain(e))
    } finally {
      save(false)
      if (!coarse()) focus()
    }
  }
  async function open() {
    const gone = trashed(items),
      list = items.filter((i) => isText(i) && !gone.has(i.id))
    if (!list.length) return os.notify('Es gibt noch keine Textdokumente.')
    const id = await os.ask({
      title: 'Dokument öffnen',
      ok: 'Öffnen',
      choices: list
        .map((i): [string, string] => [i.id, folderPath(items, i.parent) + ' / ' + i.name])
        .sort((a, b) => a[1].localeCompare(b[1], 'de')),
    })
    if (id) os.launch({ app: 'editor', file: id })
  }
  async function reload() {
    if (
      await os.ask({
        title: 'Neuere Version laden?',
        message: 'Deine Änderungen in diesem Fenster gehen dabei verloren.',
        ok: 'Neu laden',
        danger: true,
      })
    )
      os.patch(p.pid, { dirty: false })
  }
  return (
    <div
      className="stack editor"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key?.toLowerCase() === 's') {
          e.preventDefault()
          void persist(e.shiftKey)
        }
      }}
    >
      <div className="tools row" role="toolbar" aria-label="Dokument">
        <button onClick={() => os.launch('editor')} title="Neu">
          <FilePlus />
        </button>
        <button title="Öffnen" onClick={open}>
          <FolderOpen />
          <span className="wide">Öffnen</span>
        </button>
        <button disabled={saving || phase !== 'ready'} onClick={() => persist()}>
          <Save />
          Speichern
        </button>
        <button disabled={saving || phase !== 'ready'} onClick={() => persist(true)}>
          Speichern unter …
        </button>
        <button
          className={wrap ? 'selected' : ''}
          aria-pressed={wrap}
          title="Zeilenumbruch"
          onClick={() => {
            toggle(!wrap)
            large.current?.wrap(!wrap)
          }}
        >
          <WrapText />
        </button>
      </div>
      {newer && (
        <div className="hint row" role="alert">
          <span className="grow">
            Es gibt eine neuere Version. Speichern legt deine Fassung als Konfliktkopie ab.
          </span>
          <button onClick={reload}>Neu laden</button>
        </div>
      )}
      {phase === 'failed' && (
        <div className="empty" role="alert">
          <p>{error}</p>
          <button className="primary" onClick={() => retry(attempt + 1)}>
            Erneut versuchen
          </button>
        </div>
      )}
      {phase === 'binary' && file && (
        <div className="empty">
          <p>Diese Datei enthält keinen Text.</p>
          <a href={fileUrl(file)} download={file.name}>
            Herunterladen
          </a>
        </div>
      )}
      {lost && phase === 'ready' && (
        <div className="hint row" role="alert">
          Das Dokument ist nicht mehr vorhanden.
        </div>
      )}
      <textarea
        ref={area}
        aria-label="Dokument"
        aria-busy={phase === 'loading'}
        autoFocus={!coarse()}
        spellCheck={false}
        autoCapitalize="sentences"
        hidden={phase === 'failed' || phase === 'binary' || isLarge}
        readOnly={phase !== 'ready'}
        wrap={wrap ? 'soft' : 'off'}
        defaultValue=""
        onChange={edited}
      />
      <div
        ref={host}
        className="bigtext"
        hidden={!isLarge || phase === 'failed' || phase === 'binary'}
        // The desktop leaves the menu of the browser to text fields only
        onContextMenu={(e) => e.stopPropagation()}
      />
      <footer className="status">
        <span role="status">
          {phase === 'loading'
            ? 'Lädt …'
            : size.lines.toLocaleString('de') +
              (size.lines === 1 ? ' Zeile · ' : ' Zeilen · ') +
              size.chars.toLocaleString('de') +
              ' Zeichen · ' +
              (saving
                ? 'Speichert …'
                : p.dirty
                  ? 'Ungespeichert'
                  : queued
                    ? 'Offline vorgemerkt, wird bei Verbindung gesendet'
                    : file
                      ? 'Version ' + file.rev
                      : 'Neu')}
          {note && ' · ' + note}
        </span>
      </footer>
    </div>
  )
}
