import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useOS, type Props } from '../desktop/model.tsx'
import { byId, trashed, validName } from '../../packages/files/index.ts'
import type { Item } from '../../packages/contracts/index.ts'
import { coarse, loadBytes, plain } from './files.ts'
import { decodeText } from './text.ts'
const limit = 200000
const help =
  'ls [Ordner] · cd Ordner · cd .. · cat Datei · open Datei · mkdir Ordner · whoami · ps · clear\n' +
  'Pfade wie Dokumente/Notizen und /Bilder sind möglich, Namen mit Leerzeichen auch ohne Anführungszeichen.'
export function Terminal(_: Partial<Props>) {
  const os = useOS(),
    { items } = os.state
  const [lines, add] = useState(['BrowserOS Terminal · help zeigt alle Befehle.']),
    [cwd, cd] = useState('home'),
    [busy, work] = useState(false)
  const past = useRef<string[]>([]),
    at = useRef(0),
    end = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null)
  const here = items.find((i) => i.id === cwd && !i.trash),
    base = here ? cwd : 'home'
  useLayoutEffect(() => {
    const box = end.current!
    box.scrollTop = box.scrollHeight
  }, [lines])
  useEffect(() => {
    if (!coarse()) input.current?.focus()
  }, [])
  /** 'home', an item or undefined. */
  function resolve(path: string): Item | 'home' | undefined {
    const known = byId(items),
      gone = trashed(items)
    let id = path.startsWith('/') ? 'home' : base
    for (const part of path.split('/')) {
      if (!part || part === '.') continue
      if (part === '..') id = known.get(id)?.parent || 'home'
      else {
        const inside = items.filter((i) => i.parent === id && !gone.has(i.id)),
          name = part.normalize()
        const next =
          inside.find((i) => i.name.normalize() === name) ||
          inside.find((i) => i.name.normalize().toLowerCase() === name.toLowerCase())
        if (!next) return
        id = next.id
      }
    }
    return id === 'home' ? 'home' : known.get(id)
  }
  async function execute(cmd: string, arg: string): Promise<string> {
    const found = arg ? resolve(arg) : undefined,
      file = found && found !== 'home' && !found.folder ? found : undefined
    switch (cmd) {
      case 'help':
        return help
      case 'whoami':
        return os.state.name
      case 'ps':
        return os.processes.map((p) => p.pid.slice(0, 8) + ' ' + p.app).join('\n')
      case 'ls': {
        const target = arg ? found : here || 'home'
        if (!target) return 'Nicht gefunden: ' + arg
        if (file) return file.name
        const id = target === 'home' ? 'home' : target.id
        return (
          items
            .filter((i) => i.parent === id && !i.trash)
            .map((i) => i.name + (i.folder ? '/' : ''))
            .sort((a, b) => a.localeCompare(b, 'de', { numeric: true }))
            .join('   ') || 'Der Ordner ist leer.'
        )
      }
      case 'cd':
        if (arg && !found) return 'Ordner nicht gefunden: ' + arg
        if (file) return 'Kein Ordner: ' + arg
        cd(found && found !== 'home' ? found.id : 'home')
        return ''
      case 'cat': {
        if (!arg) return 'Aufruf: cat Datei'
        if (!file) return (found ? 'Das ist ein Ordner: ' : 'Datei nicht gefunden: ') + arg
        const text = decodeText(await loadBytes(file))?.text
        if (text === undefined) return 'Die Datei enthält keinen Text.'
        return text.length > limit ? text.slice(0, limit) + '\n… gekürzt. Vollständig mit: open ' + arg : text
      }
      case 'mkdir':
        if (!arg) return 'Aufruf: mkdir Ordner'
        if (!validName(arg)) return 'Dieser Name ist nicht möglich.'
        await os.act({ type: 'create', name: arg, folder: true, parent: base })
        return ''
      case 'open':
        if (!arg) return 'Aufruf: open Datei'
        if (!found || found === 'home') return 'Nicht gefunden: ' + arg
        os.open(found)
        return ''
      default:
        return 'Unbekannter Befehl: ' + cmd + '. help zeigt alle Befehle.'
    }
  }
  async function run(line: string) {
    const [, cmd, rest] = line.trim().match(/^(\S+)\s*(.*)$/) || []
    if (!cmd) return
    past.current = [...past.current.filter((l) => l !== line), line].slice(-100)
    at.current = past.current.length
    if (cmd === 'clear') return add([])
    work(true)
    let out
    try {
      out = await execute(cmd.toLowerCase(), rest.replace(/^(["'])(.*)\1$/, '$2'))
    } catch (e) {
      out = plain(e)
    }
    work(false)
    add((l) => [...l, '> ' + line, ...(out ? [out] : [])].slice(-400))
  }
  return (
    <div
      className="terminal scroll"
      ref={end}
      onClick={() => {
        if (!getSelection()?.toString()) input.current?.focus({ preventScroll: true })
      }}
    >
      <pre role="log">{lines.join('\n')}</pre>
      <form
        className="row"
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault()
          const el = input.current!
          if (busy) return
          void run(el.value)
          el.value = ''
        }}
      >
        <span className="name">{here?.name || 'C:'} &gt;</span>
        <input
          ref={input}
          aria-label="Befehl"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="send"
          name="cmd"
          onKeyDown={(e) => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
            e.preventDefault()
            at.current = Math.max(
              0,
              Math.min(past.current.length, at.current + (e.key === 'ArrowUp' ? -1 : 1)),
            )
            e.currentTarget.value = past.current[at.current] || ''
          }}
        />
      </form>
    </div>
  )
}
