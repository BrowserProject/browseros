import { useState, useEffect, useRef } from 'react'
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
  Upload,
  Download,
  X,
  ChevronRight,
  Star,
  HardDrive,
} from 'lucide-react'
import { systemFolders, folderNames, type Item } from '../../packages/contracts/index.ts'
import { ext, isImage, isMedia, lineage, formatSize, used } from '../../packages/files/index.ts'
import { AppIcon, type Props, useOS } from '../desktop/model.tsx'
import { root } from '../../packages/sync/index.ts'
export function FileIcon({ item: i, size }: { item: Item; size: number }) {
  return (
    <AppIcon
      id={
        i.folder
          ? systemFolders.includes(i.id)
            ? i.id
            : 'folder'
          : isImage(i.name)
            ? 'viewer'
            : isMedia(i.name)
              ? 'player'
              : ext(i.name) === '.bosapp'
                ? 'store'
                : ext(i.name) === '.zip'
                  ? 'archive'
                  : 'file'
      }
      size={size}
    />
  )
}
type Tab = { history: string[]; at: number }
function tab(start: string): Tab {
  return { history: [start], at: 0 }
}
export function Explorer({ p }: Props) {
  const os = useOS(),
    { state } = os,
    { items, settings: s } = state
  const [tabs, update] = useState([tab(p.folder || 'home')]),
    [index, switchTab] = useState(0)
  const [query, search] = useState(''),
    [sort, order] = useState('Name'),
    [selected, select] = useState<string[]>([])
  const view = useRef<HTMLDivElement>(null)
  const current = tabs[index],
    id = current.history[current.at]
  const path = lineage(items, id),
    folder = path.at(-1)
  const trash = id === 'trash',
    favorites = id === 'favorites',
    home = id === 'home'
  const title = folderNames[id] || folder?.name || 'Explorer',
    grid = s.view === 'grid'
  const chosen = items.filter((i) => selected.includes(i.id))
  const target = trash || favorites ? 'documents' : id
  const hidden = new Set(items.filter((i) => i.trash).map((i) => i.id))
  const visible = items
    .filter((i) => {
      if (query && !i.name.toLowerCase().includes(query.toLowerCase())) return false
      if (trash) return i.trash
      if (hidden.has(i.id) || (hidden.size && lineage(items, i.id).some((a) => a.trash))) return false
      return favorites
        ? i.favorite
        : query
          ? home || lineage(items, i.parent).some((a) => a.id === id)
          : i.parent === id
    })
    .sort(
      (a, b) =>
        Number(b.folder) - Number(a.folder) ||
        (sort === 'Größe'
          ? b.size - a.size
          : sort === 'Datum'
            ? b.time - a.time
            : a.name.localeCompare(b.name, 'de', { numeric: true })),
    )
  useEffect(() => {
    os.patch(p.pid, { folder: id, title })
    select([])
    search('')
  }, [id, title])
  function go(dest: string, at?: number) {
    update(
      tabs.map((v, n) =>
        n !== index
          ? v
          : at !== undefined
            ? { ...v, at }
            : { history: [...v.history.slice(0, v.at + 1), dest], at: v.at + 1 },
      ),
    )
  }
  function open(i: Item) {
    if (trash) void os.files('restore', [i])
    else if (i.folder) go(i.id)
    else os.open(i)
  }
  const fileAction = (op: string) => os.files(op, chosen)
  function drop(e: React.DragEvent, parent: string) {
    e.preventDefault()
    e.stopPropagation()
    const from = e.dataTransfer.getData('item') || e.dataTransfer.getData('shortcut')
    const move = items.filter((i) => (selected.includes(from) ? selected.includes(i.id) : i.id === from))
    if (e.dataTransfer.files.length) void os.upload(parent, Array.from(e.dataTransfer.files))
    else if (move.length) void os.files(trash ? 'delete' : 'move', move, parent)
  }
  const blank: Parameters<typeof os.menu>[1] = trash
    ? [
        [
          'Papierkorb leeren',
          () =>
            os.files(
              'purge',
              items.filter((i) => i.trash),
            ),
        ],
      ]
    : [
        ['Neuer Ordner', () => os.newItem(target, true)],
        ['Neues Textdokument', () => os.newItem(target, false)],
        os.clip ? ['Einfügen', () => os.paste(target)] : null,
        ['Hochladen', () => os.upload(target)],
        ['Aktualisieren', os.refresh],
      ]
  return (
    <div
      className="explorer stack"
      ref={view}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement) return
        if (e.ctrlKey && ['a', 'c', 'x', 'v', 'z'].includes(e.key)) {
          e.preventDefault()
          e.stopPropagation()
          if (e.key === 'a') select(visible.map((i) => i.id))
          if (e.key === 'v') void os.paste(target)
          if (e.key === 'c' || e.key === 'x') os.copy(selected, e.key === 'x')
          if (e.key === 'z') {
            const last = items.filter((i) => i.trash).at(-1)
            if (last) void os.files('restore', [last])
          }
        }
        if (e.key === 'F2' && chosen.length) void fileAction('rename')
        if (e.key === 'Delete' && chosen.length) void fileAction(trash ? 'purge' : 'delete')
        if (e.key === 'Enter' && chosen[0] && e.target === e.currentTarget) open(chosen[0])
      }}
    >
      <nav className="tabs row">
        {tabs.map((t, i) => {
          const k = t.history[t.at]
          return (
            <div key={i} className={'row ' + (index === i ? 'selected' : '')}>
              <button onClick={() => switchTab(i)}>
                <AppIcon id="folder" size={18} />
                {folderNames[k] || items.find((n) => n.id === k)?.name}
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
        <button
          title="Neuer Tab"
          onClick={() => {
            update([...tabs, tab('home')])
            switchTab(tabs.length)
          }}
        >
          <Plus />
        </button>
      </nav>
      <nav className="row location">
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
        <button title="Aktualisieren" onClick={os.refresh}>
          <RotateCw />
        </button>
        <div className="path row grow">
          <button onClick={() => go('home')}>
            <AppIcon id="pc" size={19} />
            {home ? 'Dieser PC' : ''}
          </button>
          {path.map((i) => (
            <button key={i.id} onClick={() => go(i.id)}>
              <ChevronRight />
              {i.name}
            </button>
          ))}
          {(trash || favorites) && title}
        </div>
        <label className="search">
          <input
            placeholder={title + ' durchsuchen'}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <Search />
        </label>
      </nav>
      <div className="tools row">
        {trash ? (
          <>
            <button disabled={!chosen.length} onClick={() => fileAction('restore')}>
              Wiederherstellen
            </button>
            <button onClick={() => os.files('purge', visible)}>Papierkorb leeren</button>
          </>
        ) : (
          <>
            <button onClick={(e) => os.menu(e, blank)}>
              <Plus /> Neu
            </button>
            <i />
            <button title="Ausschneiden" disabled={!chosen.length} onClick={() => os.copy(selected, true)}>
              <Scissors />
            </button>
            <button title="Kopieren" disabled={!chosen.length} onClick={() => os.copy(selected, false)}>
              <Copy />
            </button>
            <button title="Einfügen" disabled={!os.clip} onClick={() => os.paste(target)}>
              <Clipboard />
            </button>
            <button title="Umbenennen" disabled={chosen.length !== 1} onClick={() => fileAction('rename')}>
              <Pencil />
            </button>
            <button title="Löschen" disabled={!chosen.length} onClick={() => fileAction('delete')}>
              <Trash2 />
            </button>
            <i />
            <button title="Hochladen" onClick={() => os.upload(target)}>
              <Upload />
            </button>
            {chosen.length === 1 && !chosen[0].folder && (
              <a title="Herunterladen" href={root + 'file/' + chosen[0].id} download={chosen[0].name}>
                <Download />
              </a>
            )}
          </>
        )}
        <span className="grow" />
        <select aria-label="Sortieren nach" value={sort} onChange={(e) => order(e.target.value)}>
          {['Name', 'Größe', 'Datum'].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <button title="Ansicht ändern" onClick={() => os.set({ view: grid ? 'list' : 'grid' })}>
          {grid ? <List /> : <LayoutGrid />}
        </button>
      </div>
      <div className="split grow">
        <aside>
          {['home', 'favorites', ...systemFolders, 'trash'].map((k) => (
            <button
              key={k}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => drop(e, k)}
              className={id === k ? 'selected' : ''}
              onClick={() => go(k)}
            >
              {k === 'favorites' ? <Star color="#e8a129" fill="#ffc343" /> : <AppIcon id={k} size={21} />}{' '}
              {folderNames[k]}
            </button>
          ))}
        </aside>
        <div
          className="fileArea scroll grow"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => drop(e, target)}
          onContextMenu={(e) => os.menu(e, blank)}
          onClick={() => select([])}
        >
          {home && !query && <h3>Ordner</h3>}
          <div className={grid ? 'files' : 'details'}>
            {!grid && (
              <div className="filehead">
                <span>Name</span>
                <span>Änderungsdatum</span>
                <span>Größe</span>
              </div>
            )}
            {visible.map((i) => (
              <button
                key={i.id}
                draggable
                onDragStart={(e) => e.dataTransfer.setData('item', i.id)}
                onDrop={(e) => {
                  if (i.folder) drop(e, i.id)
                }}
                className={selected.includes(i.id) ? 'selected' : ''}
                title={i.name}
                onClick={(e) => {
                  e.stopPropagation()
                  if (!e.detail) {
                    open(i)
                    return
                  }
                  view.current?.focus()
                  select(
                    e.ctrlKey
                      ? selected.includes(i.id)
                        ? selected.filter((k) => k !== i.id)
                        : [...selected, i.id]
                      : [i.id],
                  )
                }}
                onDoubleClick={() => open(i)}
                onContextMenu={(e) => {
                  const group = selected.includes(i.id) ? chosen : [i]
                  select(group.map((x) => x.id))
                  os.menu(e, os.fileMenu(group, target))
                }}
              >
                <span>
                  {grid && isImage(i.name) ? (
                    <img loading="lazy" src={root + 'file/' + i.id} alt="" />
                  ) : (
                    <FileIcon item={i} size={grid ? 52 : 22} />
                  )}
                  {i.name}
                </span>
                {!grid && (
                  <>
                    <span>{new Date(i.time).toLocaleString(s.locale)}</span>
                    <span>{!i.folder && formatSize(i.size)}</span>
                  </>
                )}
              </button>
            ))}
          </div>
          {!visible.length && <p className="empty">{query ? 'Keine Treffer' : 'Dieser Ordner ist leer.'}</p>}
          {home && !query && (
            <>
              <h3>Geräte und Laufwerke</h3>
              <button className="drive" onClick={() => os.launch({ app: 'settings', folder: 'Speicher' })}>
                <HardDrive size={42} color="#559bda" />
                <div>
                  BrowserOS (C:)
                  <progress value={used(state)} max={state.quota} />
                  <small>
                    {formatSize(state.quota - used(state))} frei von {formatSize(state.quota)}
                  </small>
                </div>
              </button>
            </>
          )}
        </div>
      </div>
      <footer className="status">
        {visible.length} Elemente {selected.length ? ' · ' + selected.length + ' ausgewählt' : ''}
      </footer>
    </div>
  )
}
