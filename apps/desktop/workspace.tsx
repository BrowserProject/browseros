import {
  useEffect,
  useState,
  Component,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
  type PointerEvent,
} from 'react'
import { AppIcon, useOS, type Props, label, installed } from './model.tsx'
import { fit, snap, type Process } from '../../packages/core/index.ts'
import type { Box } from '../../packages/contracts/index.ts'
import {
  X,
  Minus,
  Square,
  Copy,
  FolderPlus,
  Upload,
  Paintbrush,
  Settings,
  RefreshCw,
  FilePlus,
} from 'lucide-react'
import { Explorer, FileIcon } from '../system/explorer.tsx'
import { SettingsApp, Tasks, Spaces } from '../system/settings.tsx'
import { Store } from '../system/store.tsx'
import { Editor, Calculator, Viewer, Terminal } from '../system/tools.tsx'
import { Runtime, Browser, Private } from '../../packages/runtime/host.tsx'
import { Archive } from '../system/archive.tsx'
import { Capture } from '../system/capture.tsx'
const builtins: Record<string, (props: Props) => ReactNode> = {
  archive: Archive,
  capture: Capture,
  explorer: Explorer,
  settings: SettingsApp,
  tasks: Tasks,
  editor: Editor,
  viewer: Viewer,
  player: Viewer,
  terminal: Terminal,
  calc: Calculator,
  store: Store,
  space: Spaces,
  browser: Browser,
  private: Private,
}
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <div className="empty">App wurde angehalten. Bitte neu starten.</div>
    ) : (
      this.props.children
    )
  }
}
function screen() {
  const area = document.querySelector('.work')!
  return { w: area.clientWidth, h: area.clientHeight }
}
function Frame({ p, active }: { p: Process; active: boolean }) {
  const os = useOS(),
    { state } = os
  const [preview, setPreview] = useState<Box>()
  const patch = (v: Partial<Process>) => os.patch(p.pid, v)
  const zoom = state.settings.scale / 100
  function dock(side: string) {
    if (side === 'restore') patch({ ...p.restore, max: false, restore: undefined })
    else
      patch({
        ...snap(side, screen()),
        max: side === 'max',
        restore: p.restore || { x: p.x, y: p.y, w: p.w, h: p.h },
      })
  }
  const maximize = () => dock(p.max ? 'restore' : 'max')
  function drag(e: PointerEvent, dir: string) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    const startX = e.clientX / zoom,
      startY = e.clientY / zoom,
      s = screen()
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture(e.pointerId)
    let side = ''
    target.onpointermove = (event) => {
      const x = event.clientX / zoom,
        y = event.clientY / zoom,
        dx = x - startX,
        dy = y - startY
      if (dir === 'move') {
        const b = p.max && p.restore ? { ...p.restore, x: startX - (p.restore.w * startX) / s.w, y: 0 } : p
        const lr = x < 14 ? 'left' : x > s.w - 14 ? 'right' : ''
        side = lr ? lr + (y < 70 ? 'top' : y > s.h - 70 ? 'bottom' : '') : y < 9 ? 'max' : ''
        setPreview(side ? snap(side, s) : undefined)
        patch({ ...fit({ ...b, x: b.x + dx, y: b.y + dy }, s), max: false, restore: undefined })
      } else {
        const left = dir.includes('w') ? Math.min(p.x + p.w - 300, Math.max(0, p.x + dx)) : p.x
        const top = dir.includes('n') ? Math.min(p.y + p.h - 200, Math.max(0, p.y + dy)) : p.y
        patch({
          ...fit(
            {
              x: left,
              y: top,
              w: Math.min(s.w - left, p.w + p.x - left + (dir.includes('e') ? dx : 0)),
              h: Math.min(s.h - top, p.h + p.y - top + (dir.includes('s') ? dy : 0)),
            },
            s,
          ),
          restore: undefined,
        })
      }
    }
    target.onlostpointercapture = () => {
      target.onpointermove = null
      setPreview(undefined)
      if (side) dock(side)
    }
  }
  const name = p.title || label(state, p.app)
  const App = builtins[p.app] || Runtime
  const allow = installed(state).find((r) => r.manifest.id === p.app)?.manifest.window?.resizable !== false
  return (
    <>
      {preview && (
        <div
          className="snap"
          style={{ left: preview.x, top: preview.y, width: preview.w, height: preview.h }}
        />
      )}
      <section
        aria-label={name}
        className={'window ' + (active ? 'active ' : '') + (p.max ? 'max' : '')}
        hidden={p.min || p.workspace !== os.workspace}
        style={{ left: p.x, top: p.y, width: p.w, height: p.h, zIndex: os.processes.indexOf(p) + 1 }}
        onPointerDownCapture={() => {
          if (!active) os.focus(p.pid)
        }}
      >
        <header
          onPointerDown={(e) => drag(e, 'move')}
          onDoubleClick={(e) => {
            if (!(e.target as HTMLElement).closest('button') && allow) maximize()
          }}
          onContextMenu={(e) =>
            os.menu(e, [
              ['Minimieren', () => patch({ min: true })],
              ['Links andocken', () => dock('left')],
              ['Rechts andocken', () => dock('right')],
              ['Schließen', () => os.close(p.pid)],
            ])
          }
        >
          <AppIcon id={p.app} size={19} />
          <span>
            {p.dirty ? '● ' : ''}
            {name}
          </span>
          <button aria-label="Minimieren" onClick={() => patch({ min: true })}>
            <Minus />
          </button>
          <button
            aria-label={p.max ? 'Wiederherstellen' : 'Maximieren'}
            disabled={!allow}
            onClick={maximize}
            onContextMenu={(e) =>
              os.menu(e, [
                ['Links', () => dock('left')],
                ['Rechts', () => dock('right')],
                ['Oben links', () => dock('lefttop')],
                ['Unten rechts', () => dock('rightbottom')],
              ])
            }
          >
            {p.max ? <Copy /> : <Square />}
          </button>
          <button className="close" aria-label="Schließen" onClick={() => os.close(p.pid)}>
            <X />
          </button>
        </header>
        <div className="content">
          <Boundary>
            <App p={p} />
          </Boundary>
        </div>
        {!p.max &&
          allow &&
          ['n', 's', 'w', 'e', 'ne', 'se', 'nw', 'sw'].map((d) => (
            <i key={d} className={'handle ' + d} onPointerDown={(e) => drag(e, d)} />
          ))}
      </section>
    </>
  )
}
export type Setter = Dispatch<SetStateAction<Process[]>>
export function Workspace({ replace }: { replace: Setter }) {
  const os = useOS(),
    { state, processes } = os,
    s = state.settings
  const [selected, select] = useState<string[]>([])
  const [height, setHeight] = useState(innerHeight)
  const active = processes.filter((p) => !p.min && p.workspace === os.workspace).at(-1)
  useEffect(() => {
    function resize() {
      const sz = screen()
      setHeight(sz.h)
      replace((ps) => ps.map((p) => ({ ...p, ...(p.max ? snap('max', sz) : fit(p, sz)) })))
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [replace])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        document.querySelector('dialog') ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return
      if (e.altKey && e.key === 'F4' && active) {
        e.preventDefault()
        void os.close(active.pid)
      }
      if (e.altKey && e.key.startsWith('Arrow') && active) {
        e.preventDefault()
        const side = e.key.slice(5).toLowerCase()
        os.patch(
          active.pid,
          side === 'down'
            ? { min: true }
            : {
                ...snap(side === 'up' ? 'max' : side, screen()),
                max: side === 'up',
                restore: active.restore || { x: active.x, y: active.y, w: active.w, h: active.h },
              },
        )
      }
      if (active) return
      const files = state.items.filter((i) => selected.includes(i.id))
      if (e.key === 'Delete') void os.files('delete', files)
      if (e.key === 'F2') void os.files('rename', files)
      if (e.ctrlKey && ['c', 'x'].includes(e.key))
        os.copy(
          files.map((i) => i.id),
          e.key === 'x',
        )
      if (e.ctrlKey && e.key === 'v') void os.paste('desktop')
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const icons = [
    ...s.shortcuts,
    ...state.items.filter((i) => !i.trash && i.parent === 'desktop').map((i) => i.id),
  ]
  const rows = Math.max(1, Math.floor((height - 16) / 98))
  const positions = new Map<string, [number, number]>()
  const slots = new Set<number>(),
    cols = Math.max(1, Math.floor(((innerWidth * 100) / s.scale - 8) / 92))
  for (const id of icons) {
    const pos = s.positions[id]
    if (
      pos &&
      pos[0] >= 0 &&
      pos[0] < cols &&
      pos[1] >= 0 &&
      pos[1] < rows &&
      !slots.has(pos[0] * rows + pos[1])
    ) {
      positions.set(id, pos)
      slots.add(pos[0] * rows + pos[1])
    }
  }
  let slot = 0
  for (const id of icons) {
    if (positions.has(id)) continue
    while (slots.has(slot)) slot++
    positions.set(id, [Math.floor(slot / rows), slot % rows])
    slots.add(slot)
  }
  return (
    <div
      className="work"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) select([])
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        if (e.target !== e.currentTarget) return
        const id = e.dataTransfer.getData('shortcut')
        if (id) {
          const z = s.scale / 100
          void os.set({
            positions: {
              ...s.positions,
              [id]: [
                Math.min(Math.floor((screen().w - 90) / 92), Math.max(0, Math.floor(e.clientX / z / 92))),
                Math.min(rows - 1, Math.max(0, Math.floor(e.clientY / z / 98))),
              ],
            },
          })
        } else if (e.dataTransfer.files.length) void os.upload('desktop', Array.from(e.dataTransfer.files))
        else {
          const item = state.items.find((i) => i.id === e.dataTransfer.getData('item'))
          if (item) void os.files('move', [item], 'desktop')
        }
      }}
      onContextMenu={(e) => {
        if (e.target === e.currentTarget)
          os.menu(e, [
            ['Neuer Ordner', () => os.newItem('desktop', true), <FolderPlus />],
            ['Neues Textdokument', () => os.newItem('desktop', false), <FilePlus />],
            ['Dateien hochladen', () => os.upload('desktop'), <Upload />],
            os.clip ? ['Einfügen', () => os.paste('desktop')] : null,
            [s.icons ? 'Symbole ausblenden' : 'Symbole einblenden', () => os.set({ icons: !s.icons })],
            ['Symbole anordnen', () => os.set({ positions: {} })],
            ['Aktualisieren', os.refresh, <RefreshCw />],
            ['Anpassen', () => os.launch({ app: 'settings', folder: 'Personalisierung' }), <Paintbrush />],
            ['Einstellungen', () => os.launch('settings'), <Settings />],
          ])
      }}
    >
      {s.icons &&
        icons.map((id, i) => {
          const item = state.items.find((f) => f.id === id)
          const name = item?.name || (id === 'explorer' ? 'Dieser PC' : label(state, id))
          const [col, row] = positions.get(id)!
          const open = () => (item ? os.open(item) : os.launch(id))
          return (
            <button
              draggable
              key={id}
              className={'shortcut ' + (selected.includes(id) ? 'selected' : '')}
              style={{ left: 10 + col * 92, top: 14 + row * 98 }}
              onDragStart={(e) => e.dataTransfer.setData('shortcut', id)}
              onClick={(e) => {
                if (e.detail === 0) open()
                select(e.ctrlKey ? [...selected, id] : [id])
              }}
              onDoubleClick={open}
              onContextMenu={(e) =>
                os.menu(
                  e,
                  item
                    ? os.fileMenu(
                        selected.includes(id) ? state.items.filter((f) => selected.includes(f.id)) : [item],
                        'desktop',
                      )
                    : [
                        ['Öffnen', open],
                        [
                          'Verknüpfung entfernen',
                          () => os.set({ shortcuts: s.shortcuts.filter((k) => k !== id) }),
                        ],
                      ],
                )
              }
            >
              {item ? (
                <FileIcon item={item} size={46} />
              ) : (
                <AppIcon id={id === 'explorer' ? 'pc' : id} size={46} />
              )}
              <span>{name}</span>
            </button>
          )
        })}
      {processes
        .toSorted((a, b) => a.pid.localeCompare(b.pid))
        .map((p) => (
          <Frame key={p.pid} p={p} active={p === active} />
        ))}
    </div>
  )
}
