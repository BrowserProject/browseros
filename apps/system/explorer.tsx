import { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  RotateCw,
  Search,
  Plus,
  Scissors,
  Copy,
  Clipboard,
  Pencil,
  Trash2,
  LayoutGrid,
  List,
  ListChecks,
  Ellipsis,
  Upload,
  Download,
  X,
  ChevronRight,
  Star,
  HardDrive,
} from 'lucide-react'
import { systemFolders, folderNames, type Item } from '../../packages/contracts/index.ts'
import { below, byId, lineage, formatSize, trashed, used } from '../../packages/files/index.ts'
import { useBack } from '../desktop/back.ts'
import { AppIcon, type Dropped, type Menu, type Props, useOS } from '../desktop/model.tsx'
import { coarse, draggedIds, dropped, fileUrl, plain } from './files.ts'
import { useStrip } from './strip.ts'
import { FileList, type FileListHandle } from './filelist.tsx'
export { FileIcon } from './fileicon.tsx'
type Tab = { history: string[]; at: number }
function tab(start: string): Tab {
  return { history: [start], at: 0 }
}
const none = new Set<string>(),
  names = new Intl.Collator('de', { numeric: true })
const plainName = (s: string) => s.toLowerCase().normalize()
export function Explorer({ p }: Props) {
  const os = useOS(),
    { state } = os,
    { items, settings: s } = state
  const [tabs, update] = useState([tab(p.folder || 'home')]),
    [index, switchTab] = useState(0)
  const [query, filter] = useState(''),
    [finding, find] = useState(false),
    [sort, order] = useState('Name'),
    [reverse, flip] = useState(false),
    [selected, select] = useState(none),
    [active, point] = useState(''),
    // What to select as soon as it is in the list
    [goal, seek] = useState(''),
    [picking, pick] = useState(false),
    [over, hover] = useState(''),
    [work, setWork] = useState<{ text: string; stop?: () => void }>()
  const root = useRef<HTMLDivElement>(null),
    list = useRef<FileListHandle>(null),
    there = useRef(true),
    field = useRef<HTMLInputElement>(null),
    touch = useRef(false),
    opened = useRef(0),
    anchor = useRef(''),
    typed = useRef({ text: '', at: 0 }),
    undo = useRef<{ gone?: Set<string>; steps: string[][] }>({ steps: [] })
  const current = tabs[index],
    id = current.history[current.at]
  const side = useStrip<HTMLElement>(id),
    trail = useStrip<HTMLDivElement>(id)
  const known = useMemo(() => byId(items), [items]),
    gone = useMemo(() => trashed(items), [items]),
    space = useMemo(() => used(state), [items, state.storage])
  const path = lineage(items, id, known),
    folder = path.at(-1)
  const trash = id === 'trash',
    favorites = id === 'favorites',
    home = id === 'home',
    missing = !folderNames[id] && (!folder || gone.has(id))
  const title = folderNames[id] || folder?.name || 'Explorer',
    grid = s.view === 'grid'
  const target = trash || favorites ? 'documents' : id
  const needle = plainName(query.trim())
  const visible = useMemo(() => {
    if (missing) return []
    const inside = needle && !home && !trash && !favorites ? below(items, (i) => i.id === id) : undefined
    const found = items.filter((i) => {
      if (needle && !plainName(i.name).includes(needle)) return false
      if (trash) return i.trash
      if (gone.has(i.id)) return false
      if (favorites) return i.favorite
      return needle ? home || (inside!.has(i.id) && i.id !== id) : i.parent === id
    })
    const by =
      sort === 'Größe'
        ? (a: Item, b: Item) => b.size - a.size
        : sort === 'Datum'
          ? (a: Item, b: Item) => b.time - a.time
          : (a: Item, b: Item) => names.compare(a.name, b.name)
    return found.sort(
      (a, b) =>
        Number(b.folder) - Number(a.folder) ||
        (reverse ? by(b, a) : by(a, b)) ||
        names.compare(a.name, b.name),
    )
  }, [items, gone, id, needle, sort, reverse, missing])
  const chosen = useMemo(() => visible.filter((i) => selected.has(i.id)), [visible, selected]),
    movable = chosen.filter((i) => !systemFolders.includes(i.id))
  const time = useMemo(
    () =>
      new Intl.DateTimeFormat(s.locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: s.timezone || undefined,
      }),
    [s.locale, s.timezone],
  )
  const cut = useMemo(() => (os.clip?.cut ? new Set(os.clip.ids) : undefined), [os.clip])
  const place = useCallback(
    (i: Item) =>
      lineage(items, i.parent, known)
        .map((a) => a.name)
        .join(' / '),
    [items, known],
  )
  useEffect(() => {
    there.current = true
    return () => {
      there.current = false
    }
  }, [])
  useEffect(() => {
    os.patch(p.pid, { folder: id, title })
  }, [id, title])
  useLayoutEffect(() => {
    select(none)
    point('')
    pick(false)
    field.current!.value = ''
    filter('')
    find(false)
  }, [id])
  useEffect(() => {
    if (!coarse()) list.current?.focus()
  }, [])
  // What was put into the trash since the last look, wherever that happened, is what Ctrl + Z brings back
  useEffect(() => {
    const now = new Set(items.filter((i) => i.trash).map((i) => i.id)),
      { gone, steps } = undo.current
    const step = gone && [...now].filter((k) => !gone.has(k))
    if (step?.length) steps.push(step)
    undo.current.gone = now
  }, [items])
  useLayoutEffect(() => {
    const at = goal ? visible.findIndex((i) => i.id === goal) : -1
    if (at < 0) return
    point(goal)
    select(new Set([goal]))
    anchor.current = goal
    seek('')
    list.current?.reveal(at)
  }, [visible, goal])
  // The field keeps its text itself, so that a key does not wait for the list
  function search(text: string) {
    if (field.current!.value !== text) field.current!.value = text
    startTransition(() => filter(text))
  }
  async function run(task: () => unknown) {
    try {
      await task()
    } catch (e) {
      os.notify(plain(e))
    }
    const focused = document.activeElement
    if (!focused || focused === document.body) list.current?.focus()
  }
  function go(dest: string, at?: number) {
    root.current!.querySelector('.fileArea')!.scrollTop = 0
    opened.current = Date.now()
    if ((at === undefined ? dest : current.history[at]) === folder?.parent) seek(id)
    update(
      tabs.map((v, n) =>
        n !== index
          ? v
          : at !== undefined
            ? { ...v, at }
            : dest === id
              ? v
              : { history: [...v.history.slice(0, v.at + 1), dest], at: v.at + 1 },
      ),
    )
  }
  useBack(p.pid, current.at + (picking ? 1 : 0) + (finding ? 1 : 0), () => {
    if (picking) {
      pick(false)
      select(none)
    } else if (finding) {
      search('')
      find(false)
    } else go('', current.at - 1)
  })
  function open(i: Item) {
    if (trash) void run(() => os.files('restore', [i]))
    else if (i.folder) go(i.id)
    else os.open(i)
  }
  const fileAction = (op: string) => run(() => os.files(op, movable))
  // A child that is in the trash on its own disappears together with its folder
  const purge = (list: Item[]) => {
    const ids = new Set(list.map((i) => i.id))
    return run(() =>
      os.files(
        'purge',
        list.filter((i) => !lineage(items, i.parent, known).some((a) => ids.has(a.id))),
      ),
    )
  }
  const rename = () => run(() => os.files('rename', movable))
  const create = (folder: boolean) =>
    run(async () => {
      seek((await os.newItem(target, folder)) || '')
    })
  const paste = () =>
    run(async () => {
      const before = new Set(items.map((i) => i.id)),
        moved = os.clip?.cut ? new Set(os.clip.ids) : undefined
      await os.paste(target)
      // What comes next is meant for the new files and not for the ones they were made of
      const added = os.state.items.filter(
        (i) => i.parent === target && !i.trash && (moved ? moved.has(i.id) : !before.has(i.id)),
      )
      if (added.length === 1) seek(added[0].id)
      else if (added.length) select(new Set(added.map((i) => i.id)))
    })
  const mark = (cut: boolean) =>
    os.copy(
      (cut ? movable : chosen).map((i) => i.id),
      cut,
    )
  const upload = (parent: string, drop?: Dropped) =>
    run(() =>
      os.upload(parent, drop, (text, stop) => {
        setWork(text ? { text, stop } : undefined)
        // The window may close before everything is sent
        return there.current
      }),
    )
  function drop(e: React.DragEvent, parent: string) {
    e.preventDefault()
    e.stopPropagation()
    hover('')
    if (e.dataTransfer.files.length)
      void upload(['trash', 'favorites'].includes(parent) ? 'documents' : parent, dropped(e.dataTransfer))
    else void run(() => os.place(draggedIds(e.dataTransfer), parent))
  }
  const newTab = () => {
    update([...tabs, tab('home')])
    switchTab(tabs.length)
  }
  const blank: Menu = trash
    ? [['Papierkorb leeren', () => purge(items.filter((i) => i.trash))]]
    : [
        ['Neuer Ordner', () => create(true)],
        ['Neues Textdokument', () => create(false)],
        os.clip ? ['Einfügen', paste] : null,
        ['Hochladen', () => upload(target)],
        ['Neuer Tab', newTab],
        ['Aktualisieren', () => run(os.refresh)],
      ]
  const several: Menu = [picking ? null : ['Mehrere auswählen', () => pick(true), <ListChecks />]]
  const at = (e: { target: EventTarget }) => {
    const key = (e.target as HTMLElement).closest<HTMLElement>('[data-file]')?.dataset.file
    return key ? visible.find((i) => i.id === key) : undefined
  }
  function toggle(i: Item) {
    const next = new Set(selected)
    if (!next.delete(i.id)) next.add(i.id)
    select(next)
  }
  function range(to: Item) {
    const a = Math.max(
        0,
        visible.findIndex((i) => i.id === anchor.current),
      ),
      b = visible.indexOf(to)
    select(new Set(visible.slice(Math.min(a, b), Math.max(a, b) + 1).map((i) => i.id)))
  }
  function click(e: React.MouseEvent) {
    // The second half of a double tap must not open what appeared under the finger
    if (touch.current && Date.now() - opened.current < 300) return
    const i = at(e)
    if (!i) {
      if (!picking && !(e.target as HTMLElement).closest('button')) select(none)
      return
    }
    list.current?.focus()
    point(i.id)
    if (e.shiftKey) return range(i)
    anchor.current = i.id
    if (e.ctrlKey || e.metaKey || picking || (trash && touch.current)) toggle(i)
    else if (touch.current || !e.detail) open(i)
    else select(new Set([i.id]))
  }
  function menu(e: React.MouseEvent) {
    let i = at(e),
      where: Parameters<typeof os.menu>[0] = e
    if (!i && chosen.length && (e.target as HTMLElement).getAttribute('role') === 'listbox' && !e.button) {
      // From the keyboard: at the current file
      i = chosen.find((k) => k.id === active) || chosen[0]
      const box = document.getElementById(p.pid + i.id)?.getBoundingClientRect()
      if (box)
        where = {
          clientX: box.left + 20,
          clientY: box.top + 20,
          preventDefault: () => e.preventDefault(),
          stopPropagation: () => e.stopPropagation(),
        }
    }
    if (!i) return os.menu(e, blank)
    const file = i,
      group = selected.has(file.id) ? chosen : [file]
    select(new Set(group.map((x) => x.id)))
    point(file.id)
    anchor.current = file.id
    os.menu(where, [...os.fileMenu(group, target), ...several])
  }
  function step(to: number, e: React.KeyboardEvent) {
    const i = visible[Math.max(0, Math.min(visible.length - 1, to))]
    if (!i) return
    e.preventDefault()
    point(i.id)
    list.current?.reveal(visible.indexOf(i))
    if (e.shiftKey) return range(i)
    anchor.current = i.id
    if (!e.ctrlKey && !e.metaKey) select(new Set([i.id]))
  }
  function keys(e: React.KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
    const command = e.ctrlKey || e.metaKey,
      key = e.key?.toLowerCase()
    // Any other key ends the word that is being typed
    if ((e.key?.length > 1 && e.key !== 'Shift') || command) typed.current.text = ''
    if (command && !e.altKey && !e.shiftKey && ['a', 'c', 'x', 'v', 'z'].includes(key)) {
      e.preventDefault()
      e.stopPropagation()
      if (key === 'a') select(new Set(visible.map((i) => i.id)))
      if (key === 'v' && os.clip) void paste()
      if (key === 'c' && chosen.length) mark(false)
      if (key === 'x' && movable.length) mark(true)
      if (key === 'z') {
        const last = undo.current.steps.pop(),
          back = items.filter((i) => i.trash && last?.includes(i.id))
        if (back.length) void run(() => os.files('restore', back))
      }
      return
    }
    if (e.key === 'F2' && movable.length === 1 && !trash) return void rename()
    if (e.key === 'Delete' && movable.length) return void (trash ? purge(movable) : fileAction('delete'))
    if ((e.target as HTMLElement).getAttribute('role') !== 'listbox' || e.altKey) return
    const now = visible.findIndex((i) => i.id === active),
      columns = grid ? list.current!.columns() : 1,
      page = columns * 5
    if (e.key === 'ArrowDown') step(now < 0 ? 0 : Math.min(now + columns, visible.length - 1), e)
    else if (e.key === 'ArrowUp') step(now < columns ? Math.max(now, 0) : now - columns, e)
    else if (e.key === 'ArrowRight' && grid) step(now + 1, e)
    else if (e.key === 'ArrowLeft' && grid) step(now - 1, e)
    else if (e.key === 'Home') step(0, e)
    else if (e.key === 'End') step(visible.length - 1, e)
    else if (e.key === 'PageDown') step(now + page, e)
    else if (e.key === 'PageUp') step(now - page, e)
    else if (e.key === 'Enter' && chosen.length) open(visible[now] || chosen[0])
    else if (e.key === 'Backspace') {
      if (current.at) go('', current.at - 1)
    } else if (e.key === 'Escape') {
      select(none)
      pick(false)
    } else if (e.key === ' ' && !typed.current.text && visible[now]) {
      e.preventDefault()
      if (command || picking) toggle(visible[now])
      else select(new Set([active]))
    } else if (e.key?.length === 1 && !command) {
      const fresh = Date.now() - typed.current.at > 800
      const text = (fresh ? '' : typed.current.text) + plainName(e.key)
      typed.current = { text, at: Date.now() }
      // The same letter again goes on to the next file with it
      const word = /^(.)\1+$/u.test(text) ? text[0] : text,
        from = word.length === 1 ? now + 1 : Math.max(now, 0)
      const hit = [...visible.slice(from), ...visible.slice(0, from)].find((i) =>
        plainName(i.name).startsWith(word),
      )
      if (hit) step(visible.indexOf(hit), e)
    }
  }
  const head = (name: string, label: string) => (
    <button
      title={'Nach ' + name + ' sortieren'}
      onClick={() => {
        flip(sort === name && !reverse)
        order(name)
      }}
    >
      {label}
      {sort === name && (reverse === (name === 'Name') ? ' ↓' : ' ↑')}
    </button>
  )
  const size = chosen.reduce((n, i) => n + i.size, 0)
  return (
    <div className="explorer stack" ref={root} onKeyDown={keys}>
      <nav className={'tabs row' + (tabs.length > 1 ? ' many' : '')} aria-label="Tabs">
        {tabs.map((t, i) => {
          const k = t.history[t.at]
          return (
            <div key={i} className={'row ' + (index === i ? 'selected' : '')}>
              <button aria-current={index === i ? 'page' : undefined} onClick={() => switchTab(i)}>
                <AppIcon id="folder" size={18} />
                <span>{folderNames[k] || known.get(k)?.name || 'Explorer'}</span>
              </button>
              {tabs.length > 1 && (
                <button
                  title="Tab schließen"
                  onClick={() => {
                    update(tabs.filter((x) => x !== t))
                    switchTab(Math.max(0, index - (i <= index ? 1 : 0)))
                  }}
                >
                  <X />
                </button>
              )}
            </div>
          )
        })}
        <button title="Neuer Tab" onClick={newTab}>
          <Plus />
        </button>
      </nav>
      <nav className={'row location' + (finding ? ' finding' : '')} aria-label="Ordner">
        <button title="Zurück" disabled={!current.at} onClick={() => go('', current.at - 1)}>
          <ArrowLeft />
        </button>
        <button
          title="Vor"
          disabled={current.at + 1 === current.history.length}
          onClick={() => go('', current.at + 1)}
        >
          <ArrowRight />
        </button>
        <button title="Nach oben" disabled={home} onClick={() => go(folder?.parent || 'home')}>
          <ArrowUp />
        </button>
        <button className="wide" title="Aktualisieren" onClick={() => run(os.refresh)}>
          <RotateCw />
        </button>
        <div className="path row grow" ref={trail}>
          <button title="Dieser PC" onClick={() => go('home')}>
            <AppIcon id="pc" size={19} />
            {home ? 'Dieser PC' : ''}
          </button>
          {path.map((i) => (
            <button key={i.id} aria-current={i.id === id ? 'location' : undefined} onClick={() => go(i.id)}>
              <ChevronRight />
              {i.name}
            </button>
          ))}
          {(trash || favorites) && title}
        </div>
        <label className="search">
          <input
            type="search"
            enterKeyHint="search"
            aria-label={title + ' durchsuchen'}
            placeholder={title + ' durchsuchen'}
            ref={field}
            defaultValue=""
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                search('')
                find(false)
                list.current?.focus()
              }
              if (e.key === 'ArrowDown') {
                list.current?.focus()
                step(0, e)
              }
              if (e.key === 'Enter' && coarse()) e.currentTarget.blur()
            }}
          />
          <Search />
        </label>
        <button
          className="narrow"
          title={finding ? 'Suche schließen' : 'Suchen'}
          aria-expanded={finding}
          onClick={() => {
            if (finding) search('')
            find(!finding)
            if (!finding) setTimeout(() => field.current?.focus())
          }}
        >
          {finding ? <X /> : <Search />}
        </button>
      </nav>
      <div className="tools row" role="toolbar" aria-label="Dateiaktionen">
        {trash ? (
          <>
            <button disabled={!chosen.length} onClick={() => fileAction('restore')}>
              Wiederherstellen
            </button>
            <button
              disabled={!items.some((i) => i.trash)}
              onClick={() => purge(items.filter((i) => i.trash))}
            >
              Papierkorb leeren
            </button>
            {!picking && (
              <button title="Mehrere auswählen" disabled={!visible.length} onClick={() => pick(true)}>
                <ListChecks />
              </button>
            )}
          </>
        ) : (
          <>
            <button disabled={missing} onClick={(e) => os.menu(e, blank)}>
              <Plus /> Neu
            </button>
            <i />
            <button
              className="wide"
              title="Ausschneiden"
              disabled={!movable.length}
              onClick={() => mark(true)}
            >
              <Scissors />
            </button>
            <button className="wide" title="Kopieren" disabled={!chosen.length} onClick={() => mark(false)}>
              <Copy />
            </button>
            <button title="Einfügen" disabled={!os.clip || missing} onClick={paste}>
              <Clipboard />
            </button>
            <button
              className="wide"
              title="Umbenennen"
              disabled={chosen.length !== 1 || movable.length !== 1}
              onClick={rename}
            >
              <Pencil />
            </button>
            <button title="Löschen" disabled={!movable.length} onClick={() => fileAction('delete')}>
              <Trash2 />
            </button>
            <button
              title="Weitere Aktionen"
              disabled={!visible.length}
              onClick={(e) => os.menu(e, [...(chosen.length ? os.fileMenu(chosen, target) : []), ...several])}
            >
              <Ellipsis />
            </button>
            <i />
            {/* With files selected a narrow window has no room for it, "Neu" offers the same */}
            <button
              className={chosen.length ? 'wide' : ''}
              title="Hochladen"
              disabled={missing}
              onClick={() => upload(target)}
            >
              <Upload />
            </button>
            {chosen.length === 1 && !chosen[0].folder && (
              <a className="wide" title="Herunterladen" href={fileUrl(chosen[0])} download={chosen[0].name}>
                <Download />
              </a>
            )}
          </>
        )}
        <span className="grow" />
        <select
          aria-label="Sortieren nach"
          value={sort}
          onChange={(e) => {
            flip(false)
            order(e.target.value)
          }}
        >
          {['Name', 'Größe', 'Datum'].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <button title="Ansicht ändern" onClick={() => run(() => os.set({ view: grid ? 'list' : 'grid' }))}>
          {grid ? <List /> : <LayoutGrid />}
        </button>
      </div>
      {picking && (
        <div className="tools row" role="group" aria-label="Auswahl">
          <span className="grow">{chosen.length} ausgewählt</span>
          <button
            disabled={!visible.length}
            onClick={() =>
              select(chosen.length === visible.length ? none : new Set(visible.map((i) => i.id)))
            }
          >
            {chosen.length && chosen.length === visible.length ? 'Keine' : 'Alle'}
          </button>
          <button
            className="primary"
            onClick={() => {
              pick(false)
              select(none)
            }}
          >
            Fertig
          </button>
        </div>
      )}
      <div className="split grow">
        <aside ref={side}>
          {['home', 'favorites', ...systemFolders, 'trash'].map((k) => (
            <button
              key={k}
              aria-current={id === k ? 'page' : undefined}
              onDragOver={(e) => {
                e.preventDefault()
                if (over !== k) hover(k)
              }}
              onDragLeave={() => hover('')}
              onDrop={(e) => drop(e, k)}
              className={(id === k ? 'selected' : '') + (over === k ? ' over' : '')}
              onClick={() => go(k)}
            >
              {k === 'favorites' ? <Star color="#e8a129" fill="#ffc343" /> : <AppIcon id={k} size={21} />}{' '}
              <span>{folderNames[k]}</span>
            </button>
          ))}
        </aside>
        <div
          className="fileArea scroll grow"
          onPointerDown={(e) => {
            touch.current = e.pointerType !== 'mouse'
          }}
          onClick={click}
          onDoubleClick={(e) => {
            const i = at(e)
            if (i && !touch.current && !picking) open(i)
          }}
          onContextMenu={menu}
          onDragStart={(e) => {
            const i = at(e)
            if (!i) return
            e.dataTransfer.setData(
              'items',
              JSON.stringify(selected.has(i.id) ? chosen.map((k) => k.id) : [i.id]),
            )
          }}
          onDragOver={(e) => {
            e.preventDefault()
            const i = at(e),
              next = i?.folder && !trash ? i.id : ''
            if (next !== over) hover(next)
          }}
          onDragLeave={(e) => {
            if (over && !e.currentTarget.contains(e.relatedTarget as Node)) hover('')
          }}
          onDrop={(e) => {
            const i = at(e)
            drop(e, trash ? 'trash' : i?.folder ? i.id : favorites ? 'favorites' : id)
          }}
        >
          {home && !needle && <h3>Ordner</h3>}
          {!grid && !!visible.length && (
            <div className="filehead">
              {head('Name', 'Name')}
              {head('Datum', 'Änderungsdatum')}
              {head('Größe', 'Größe')}
            </div>
          )}
          <FileList
            ref={list}
            files={visible}
            label={title}
            prefix={p.pid}
            selected={selected}
            active={active}
            cut={cut}
            over={over}
            place={needle || favorites || trash ? place : undefined}
            grid={grid}
            picking={picking}
            time={time}
          />
          {!visible.length && (
            <p className="empty">
              {missing ? (
                <>
                  Dieser Ordner ist nicht mehr vorhanden.
                  <br />
                  <button className="primary" onClick={() => go('home')}>
                    Zu Dieser PC
                  </button>
                </>
              ) : needle ? (
                'Keine Treffer'
              ) : trash ? (
                'Der Papierkorb ist leer.'
              ) : (
                'Dieser Ordner ist leer.'
              )}
            </p>
          )}
          {home && !needle && (
            <>
              <h3>Geräte und Laufwerke</h3>
              <button className="drive" onClick={() => os.launch({ app: 'settings', folder: 'Speicher' })}>
                <HardDrive size={42} color="#559bda" />
                <div>
                  BrowserOS (C:)
                  <progress aria-label="Belegter Speicher" value={space} max={state.quota} />
                  <small>
                    {formatSize(Math.max(0, state.quota - space))} frei von {formatSize(state.quota)}
                  </small>
                </div>
              </button>
            </>
          )}
        </div>
      </div>
      <footer className="status">
        <span role="status">
          {work?.text ||
            visible.length +
              (visible.length === 1 ? ' Element' : ' Elemente') +
              (chosen.length
                ? ' · ' + chosen.length + ' ausgewählt' + (size ? ' · ' + formatSize(size) : '')
                : '')}
        </span>
        {work?.stop && <button onClick={work.stop}>Abbrechen</button>}
      </footer>
    </div>
  )
}
