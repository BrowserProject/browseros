import { useEffect, useState, useRef } from 'react'
import { Save, FolderOpen, FilePlus, ZoomIn, ZoomOut, RotateCw, WrapText } from 'lucide-react'
import { useOS, type Props } from '../desktop/model.tsx'
import { readFile, root } from '../../packages/sync/index.ts'
import { formatSize, isMedia } from '../../packages/files/index.ts'
export function Editor({ p }: Props) {
  const os = useOS(),
    file = os.state.items.find((i) => i.id === p.file)
  const [text, write] = useState(''),
    [rev, revision] = useState<number>(),
    [wrap, toggle] = useState(true),
    [loading, load] = useState(!!p.file),
    [saving, save] = useState(false)
  useEffect(() => {
    let alive = true
    if (file && !p.dirty && file.rev !== rev) {
      load(true)
      readFile(file.id, file.rev)
        .then((b) => b.text())
        .then((t) => {
          if (alive) {
            write(t)
            revision(file.rev)
            load(false)
          }
        })
    } else if (!file) load(false)
    return () => {
      alive = false
    }
  }, [p.file, file?.rev, p.dirty, rev])
  useEffect(() => {
    os.patch(p.pid, { title: (file?.name || 'Unbenannt') + ' – Editor' })
  }, [file?.name])
  async function persist(as = false) {
    if (saving || loading) return
    save(true)
    try {
      const name =
        !file || as
          ? await os.ask({
              title: 'Speichern unter',
              input: file?.name || 'Dokument.txt',
              message: 'Zielordner · Dokumente',
              ok: 'Speichern',
            })
          : file.name
      if (!name) return
      const r = await os.act(
        { type: 'write', name, parent: 'documents', id: as ? undefined : file?.id, rev },
        new Blob([text]),
      )
      revision(r.rev)
      os.patch(p.pid, { file: r.id, dirty: false })
    } finally {
      save(false)
    }
  }
  async function open() {
    const id = await os.ask({
      title: 'Dokument öffnen',
      choices: os.state.items.filter((i) => !i.folder && !i.trash).map((i) => [i.id, i.name]),
    })
    if (id) os.launch({ app: 'editor', file: id })
  }
  return (
    <div
      className="stack editor"
      onKeyDown={(e) => {
        if (e.ctrlKey && e.key === 's') {
          e.preventDefault()
          void persist(e.shiftKey)
        }
      }}
    >
      <div className="tools row">
        <button onClick={() => os.launch('editor')} title="Neu">
          <FilePlus />
        </button>
        <button onClick={open}>
          <FolderOpen />
          Öffnen
        </button>
        <button disabled={saving || loading} onClick={() => persist()}>
          <Save />
          Speichern
        </button>
        <button onClick={() => persist(true)}>Speichern unter …</button>
        <button className={wrap ? 'selected' : ''} title="Zeilenumbruch" onClick={() => toggle(!wrap)}>
          <WrapText />
        </button>
      </div>
      <textarea
        aria-label="Dokument"
        autoFocus
        spellCheck={false}
        disabled={loading || saving}
        wrap={wrap ? 'soft' : 'off'}
        value={text}
        onChange={(e) => {
          write(e.target.value)
          if (!p.dirty) os.patch(p.pid, { dirty: true })
        }}
      />
      <footer className="status">
        {text.split('\n').length} Zeilen · {text.length} Zeichen · UTF-8 ·{' '}
        {loading ? 'Lädt …' : p.dirty ? 'Ungespeichert' : file ? 'Version ' + rev : 'Neu'}
      </footer>
    </div>
  )
}
export function Viewer({ p }: Props) {
  const os = useOS(),
    file = os.state.items.find((i) => i.id === p.file)
  const [zoom, scale] = useState(1),
    [angle, rotate] = useState(0)
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (video.current) video.current.volume = os.state.settings.volume / 100
  }, [os.state.settings.volume, file])
  if (!file)
    return (
      <div className="empty">
        <button className="primary" onClick={() => os.launch('explorer')}>
          Datei im Explorer auswählen
        </button>
      </div>
    )
  const url = root + 'file/' + file.id
  return (
    <div className="stack">
      <div className="tools row">
        {file.name} · {formatSize(file.size)}
        <span className="grow" />
        {!isMedia(file.name) && (
          <>
            <button onClick={() => scale(Math.max(0.2, zoom - 0.2))}>
              <ZoomOut />
            </button>
            <button onClick={() => scale(zoom + 0.2)}>
              <ZoomIn />
            </button>
            <button onClick={() => rotate(angle + 90)}>
              <RotateCw />
            </button>
            <button onClick={() => os.set({ wallpaper: file.id })}>Als Hintergrund</button>
          </>
        )}
      </div>
      <div className="media grow">
        {isMedia(file.name) ? (
          <video controls ref={video} src={url} muted={os.state.settings.mute} />
        ) : (
          <img
            style={{ transform: 'scale(' + zoom + ') rotate(' + angle + 'deg)' }}
            src={url}
            alt={file.name}
          />
        )}
      </div>
    </div>
  )
}
export function Calculator() {
  const [v, set] = useState('0'),
    [last, put] = useState<number>(),
    [op, operator] = useState(''),
    [fresh, reset] = useState(false)
  function press(k: string) {
    if (k === 'C') {
      set('0')
      put(undefined)
      operator('')
      reset(false)
      return
    }
    if (k === '⌫') {
      set(v.slice(0, -1) || '0')
      return
    }
    if (k === '±' || k === '%') {
      set(String(k === '±' ? -Number(v) : Number(v) / 100))
      return
    }
    if (/[0-9.]/.test(k)) {
      if (!fresh && k === '.' && v.includes('.')) return
      set((fresh || v === '0' ? (k === '.' ? '0' : '') : v) + k)
      reset(false)
      return
    }
    const a = last ?? Number(v),
      b = Number(v)
    const result = fresh
      ? a
      : op === '+'
        ? a + b
        : op === '−'
          ? a - b
          : op === '×'
            ? a * b
            : op === '÷'
              ? a / b
              : b
    set(Number.isFinite(result) ? String(+result.toPrecision(12)) : 'Fehler')
    put(k === '=' ? undefined : result)
    operator(k === '=' ? '' : k)
    reset(true)
  }
  return (
    <div
      className="calculator"
      tabIndex={0}
      onKeyDown={(e) => {
        const k =
          ({ '*': '×', '/': '÷', '-': '−', Enter: '=', Backspace: '⌫' } as Record<string, string>)[e.key] ||
          e.key
        if ('0123456789.÷×−+=⌫'.includes(k)) {
          e.preventDefault()
          press(k)
        }
      }}
    >
      <small>
        {last} {op}
      </small>
      <output>{v.replace('.', ',')}</output>
      <div>
        {[
          '%',
          'C',
          '⌫',
          '÷',
          '7',
          '8',
          '9',
          '×',
          '4',
          '5',
          '6',
          '−',
          '1',
          '2',
          '3',
          '+',
          '±',
          '0',
          '.',
          '=',
        ].map((k) => (
          <button className={k === '=' ? 'primary' : ''} key={k} onClick={() => press(k)}>
            {k === '.' ? ',' : k}
          </button>
        ))}
      </div>
    </div>
  )
}
export function Terminal() {
  const os = useOS()
  const [lines, add] = useState(['BrowserOS Terminal · help zeigt alle Befehle.'])
  const [cwd, cd] = useState('home')
  const items = os.state.items.filter((i) => i.parent === cwd && !i.trash)
  async function run(line: string) {
    const [cmd, ...args] = line.split(' '),
      arg = args.join(' '),
      i = items.find((i) => i.name === arg)
    let out = ''
    switch (cmd) {
      case 'clear':
        add([])
        return
      case 'help':
        out = 'ls · cd Ordner · cd .. · cat Datei · open Datei · mkdir Ordner · whoami · ps · clear'
        break
      case 'whoami':
        out = os.state.name
        break
      case 'ps':
        out = os.processes.map((p) => p.pid.slice(0, 8) + ' ' + p.app).join('\n')
        break
      case 'ls':
        out = items.map((i) => i.name + (i.folder ? '/' : '')).join('   ')
        break
      case 'cd':
        if (arg === '..') cd(os.state.items.find((i) => i.id === cwd)?.parent || 'home')
        else if (i?.folder) cd(i.id)
        else out = 'Ordner fehlt'
        break
      case 'cat':
        out = i && !i.folder ? await (await readFile(i.id)).text() : 'Datei fehlt'
        break
      case 'mkdir':
        await os.act({ type: 'create', name: arg, folder: true, parent: cwd })
        break
      case 'open':
        if (i) os.open(i)
        else out = 'Datei fehlt'
        break
      default:
        out = 'Unbekannter Befehl'
    }
    add((l) => [...l, '> ' + line, out])
  }
  return (
    <div className="terminal scroll">
      <pre>{lines.join('\n')}</pre>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          const el = e.currentTarget.elements.namedItem('cmd') as HTMLInputElement
          void run(el.value)
          el.value = ''
        }}
      >
        {os.state.items.find((i) => i.id === cwd)?.name || 'C:'} &gt;
        <input autoFocus autoComplete="off" name="cmd" />
      </form>
    </div>
  )
}
