import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import {
  AppIcon,
  FileIcon,
  area,
  compact,
  editable,
  label,
  installed,
  matches,
  useDesk,
  useMedia,
} from './model.tsx'
import { Content, preload } from './programs.tsx'
import { dock, edge, fit, placed, resize, snap, undock, type Process } from '../../packages/core/index.ts'
import type { Box } from '../../packages/contracts/index.ts'
import { byId } from '../../packages/files/index.ts'
import { draggedIds, dropped } from '../system/files.ts'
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
const px = (b: Box) => ({ left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' })
const Frame = memo(function Frame({
  p,
  box: shown,
  active,
  hidden,
  z,
}: {
  p: Process
  box: Box
  active: boolean
  hidden: boolean
  z: number
}) {
  const os = useDesk(),
    { state } = os
  const phone = useMedia(compact)
  const section = useRef<HTMLElement>(null),
    last = useRef<HTMLElement>(null)
  const patch = (v: Partial<Process>) => os.patch(p.pid, v)
  function take() {
    const el = section.current!
    if (!active || el.contains(document.activeElement) || document.querySelector('dialog[open]')) return
    // Focusing a text field again would bring up the on-screen keyboard.
    const field = last.current?.isConnected && !(editable(last.current) && matches('(pointer: coarse)'))
    ;(field ? last.current! : el).focus({ preventScroll: true })
  }
  useEffect(take, [active])
  // The overview may lead to the window that is in front already, and takes the focus with it when it closes
  useEffect(() => {
    if (!os.panel && document.activeElement === document.body) take()
  }, [!os.panel])
  useEffect(() => () => os.put({ preview: undefined }), [])
  const put = (side: string) => patch(dock(p, side, area()))
  const maximize = () => (p.max ? patch(undock(p)) : put('max'))
  /** Moves the element itself once per frame. React only learns the result at the end. */
  function drag(e: PointerEvent, dir: string) {
    const el = section.current!,
      grip = e.currentTarget as HTMLElement
    if (e.button !== 0 || (e.target as HTMLElement).closest('button') || grip.onpointermove || phone) return
    e.preventDefault()
    const work = document.querySelector<HTMLElement>('.work')!,
      zoom = os.zoom,
      s = area(),
      id = e.pointerId
    const at = (e: { clientX: number; clientY: number }) => ({
      x: (e.clientX * 100) / zoom - work.offsetLeft,
      y: (e.clientY * 100) / zoom - work.offsetTop,
    })
    const from = at(e)
    let to = from,
      start = shown,
      box = shown,
      // Size and place of its own, which a small screen may not have room for
      own: Box = { x: p.x, y: p.y, w: p.w, h: p.h },
      side = '',
      frame = 0,
      moved = false
    const draw = () => {
      frame = 0
      const dx = to.x - from.x,
        dy = to.y - from.y
      if (!moved) {
        if (Math.hypot(dx, dy) < 4) return
        moved = true
        if (dir === 'move' && (p.max || p.side)) {
          own = p.restore || { x: 0, y: 0, w: s.w * 0.7, h: s.h * 0.7 }
          // The title bar stays under the pointer
          const share = (from.x - shown.x) / shown.w
          start = fit({ ...own, x: from.x - Math.min(own.w, s.w) * share, y: shown.y }, s)
          flushSync(() => patch({ ...undock(p), ...start }))
        }
        if (dir === 'move') el.style.willChange = 'transform'
      }
      if (dir === 'move') {
        box = fit({ ...start, x: start.x + dx, y: start.y + dy }, s)
        el.style.transform = `translate(${box.x - start.x}px, ${box.y - start.y}px)`
        const next = edge(to.x, to.y, s)
        if (next !== side) os.put({ preview: next ? snap(next, s) : undefined })
        side = next
      } else {
        box = resize(start, dir, dx, dy, s)
        Object.assign(el.style, px(box))
      }
    }
    grip.setPointerCapture(id)
    grip.onpointermove = (event) => {
      if (event.pointerId !== id || os.menus) return
      to = at(event)
      frame ||= requestAnimationFrame(draw)
    }
    grip.onlostpointercapture = () => {
      grip.onpointermove = grip.onlostpointercapture = null
      if (frame) {
        cancelAnimationFrame(frame)
        draw()
      }
      if (!moved) return
      const done = side ? snap(side, s) : box
      el.style.willChange = el.style.transform = ''
      Object.assign(el.style, px(done))
      os.put({ preview: undefined })
      if (side) patch({ ...dock(p, side, s), restore: p.restore || own })
      else if (dir !== 'move') patch({ ...box, max: false, side: undefined, restore: undefined })
      else patch({ ...own, x: box.x, y: box.y })
    }
  }
  const name = p.title || label(state, p.app)
  const allow = installed(state).find((r) => r.manifest.id === p.app)?.manifest.window?.resizable !== false
  return (
    <section
      ref={section}
      tabIndex={-1}
      data-pid={p.pid}
      aria-label={name}
      className={'window ' + (active ? 'active ' : '') + (p.max ? 'max' : '')}
      hidden={hidden}
      style={{ ...px(shown), zIndex: z }}
      onFocus={(e) => {
        last.current = e.target
      }}
      onPointerDownCapture={() => {
        if (!active) os.focus(p.pid)
      }}
    >
      <header
        onPointerDown={(e) => drag(e, 'move')}
        onDoubleClick={(e) => {
          if (!(e.target as HTMLElement).closest('button') && allow && !phone) maximize()
        }}
        onContextMenu={(e) =>
          os.menu(e, [
            ['Minimieren', () => patch({ min: true })],
            phone ? null : ['Links andocken', () => put('left')],
            phone ? null : ['Rechts andocken', () => put('right')],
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
        {!phone && (
          <button
            aria-label={p.max ? 'Wiederherstellen' : 'Maximieren'}
            disabled={!allow}
            onClick={maximize}
            onContextMenu={(e) =>
              os.menu(e, [
                ['Links', () => put('left')],
                ['Rechts', () => put('right')],
                ['Oben links', () => put('lefttop')],
                ['Oben rechts', () => put('righttop')],
                ['Unten links', () => put('leftbottom')],
                ['Unten rechts', () => put('rightbottom')],
              ])
            }
          >
            {p.max ? <Copy /> : <Square />}
          </button>
        )}
        <button className="close" aria-label="Schließen" onClick={() => os.close(p.pid)}>
          <X />
        </button>
      </header>
      <div className="content">
        <Content p={p} />
      </div>
      {!p.max &&
        !phone &&
        allow &&
        ['n', 's', 'w', 'e', 'ne', 'se', 'nw', 'sw'].map((d) => (
          <i key={d} className={'handle ' + d} onPointerDown={(e) => drag(e, d)} />
        ))}
    </section>
  )
})
function Windows() {
  const { processes, workspace } = useDesk(),
    [screen, measure] = useState(area)
  useLayoutEffect(() => {
    const update = () =>
      measure((s) => {
        const next = area()
        return s.w === next.w && s.h === next.h ? s : next
      })
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  const active = processes.findLast((p) => !p.min && p.workspace === workspace)
  // Sorted by a fixed key: the stacking changes through z-index only. Moving an iframe in the DOM reloads it.
  return processes
    .map((p, i) => ({ p, z: i + 1 }))
    .sort((a, b) => a.p.pid.localeCompare(b.p.pid))
    .map(({ p, z }) => (
      <Frame
        key={p.pid}
        p={p}
        box={placed(p, screen)}
        z={z}
        active={p === active}
        hidden={!!p.min || p.workspace !== workspace}
      />
    ))
}
function Snap() {
  const { preview } = useDesk()
  return preview && <div className="snap" style={px(preview)} />
}
/** Desktop icons lie on a grid of 92 x 98. */
function cells() {
  const { w, h } = area()
  return { cols: Math.max(1, Math.floor((w - 8) / 92)), rows: Math.max(1, Math.floor((h - 16) / 98)) }
}
function Icons() {
  const os = useDesk(),
    { state } = os,
    s = state.settings
  const [selected, select] = useState<string[]>([])
  const [grid, setGrid] = useState(cells)
  const layer = useRef<HTMLDivElement>(null),
    pointer = useRef('mouse'),
    press = useRef<{ icon: HTMLElement; x: number; y: number; moving: boolean }>(undefined)
  const known = useMemo(() => byId(state.items), [state.items])
  useEffect(() => {
    // Without this the browser takes the move for scrolling
    const hold = (e: TouchEvent) => {
      if (press.current && (press.current.moving || os.menus) && e.cancelable) e.preventDefault()
    }
    const el = layer.current!
    el.addEventListener('touchmove', hold, { passive: false })
    return () => el.removeEventListener('touchmove', hold)
  }, [])
  useLayoutEffect(() => {
    const measure = () =>
      setGrid((g) => {
        const next = cells()
        return g.cols === next.cols && g.rows === next.rows ? g : next
      })
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        document.querySelector('dialog') ||
        os.menus ||
        editable(e.target) ||
        os.processes.some((p) => !p.min && p.workspace === os.workspace)
      )
        return
      const files = os.state.items.filter((i) => selected.includes(i.id))
      if (e.key === 'Delete') void os.files('delete', files)
      if (e.key === 'F2') void os.files('rename', files)
      const command = e.ctrlKey || e.metaKey
      if (command && ['c', 'x'].includes(e.key) && files.length)
        os.copy(
          files.map((i) => i.id),
          e.key === 'x',
        )
      if (command && e.key === 'v') void os.paste('desktop')
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [selected])
  const { cols, rows } = grid
  const icons = [
    ...s.shortcuts,
    ...state.items.filter((i) => !i.trash && i.parent === 'desktop').map((i) => i.id),
  ]
  const positions = new Map<string, [number, number]>()
  const slots = new Set<number>()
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
  /** Folder or trash whose icon is at this place. */
  function folderAt(el?: EventTarget | null) {
    const id = (el as Element | null | undefined)?.closest?.<HTMLElement>('.shortcut')?.dataset.id
    return id === 'trash' || known.get(id!)?.folder ? id : undefined
  }
  /** `ids` are icons of this desktop with the one under the pointer first, `files` what they and others stand for. */
  function drop(ids: string[], files: string[], clientX: number, clientY: number, into?: string) {
    if (into && !ids.includes(into)) return void os.place(files, into)
    const from = positions.get(ids[0])
    if (!from) return void os.place(files, 'desktop')
    const work = document.querySelector<HTMLElement>('.work')!
    const inside = (n: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor(n)))
    const x = (clientX * 100) / os.zoom - work.offsetLeft + layer.current!.scrollLeft,
      y = (clientY * 100) / os.zoom - work.offsetTop
    const col = inside(x / 92, cols),
      row = inside(y / 98, rows)
    const next = { ...s.positions }
    // The icon that is there already changes places
    if (ids.length === 1)
      for (const [id, at] of positions) if (at[0] === col && at[1] === row) next[id] = from
    for (const id of ids) {
      const at = positions.get(id)
      if (at) next[id] = [inside(at[0] + col - from[0], cols), inside(at[1] + row - from[1], rows)]
    }
    void os.set({ positions: next })
  }
  /** A finger that moves on after a long press takes the icon along instead of the menu. */
  function lift(e: PointerEvent) {
    const p = press.current
    if (!p) return
    const dx = e.clientX - p.x,
      dy = e.clientY - p.y
    if (!p.moving) {
      if (!os.menus || Math.hypot(dx, dy) < 14) return
      p.moving = true
      os.put({ menus: undefined })
      p.icon.classList.add('moving')
    }
    p.icon.style.translate = (dx * 100) / os.zoom + 'px ' + (dy * 100) / os.zoom + 'px'
  }
  function put() {
    const p = press.current
    press.current = undefined
    if (!p?.moving) return
    p.icon.classList.remove('moving')
    p.icon.style.translate = ''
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
      className="icons"
      ref={layer}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) select([])
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        const { dataTransfer: data } = e,
          into = folderAt(e.target)
        if (data.files.length) void os.upload(into && into !== 'trash' ? into : 'desktop', dropped(data))
        else
          drop(
            data.getData('shortcut').split(' ').filter(Boolean),
            draggedIds(data),
            e.clientX,
            e.clientY,
            into,
          )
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
        icons.map((id) => {
          const item = known.get(id)
          const name = item?.name || (id === 'explorer' ? 'Dieser PC' : label(state, id))
          const [col, row] = positions.get(id)!
          const open = () => (item ? os.open(item) : os.launch(id))
          return (
            <button
              draggable
              key={id}
              className={'shortcut ' + (selected.includes(id) ? 'selected' : '')}
              style={{ left: 10 + col * 92, top: 14 + row * 98 }}
              data-id={id}
              onDragStart={(e) => {
                const ids = selected.includes(id) ? [id, ...selected.filter((k) => k !== id)] : [id]
                e.dataTransfer.setData('shortcut', ids.join(' '))
                e.dataTransfer.setData('items', JSON.stringify(ids.filter((k) => known.has(k))))
              }}
              onPointerEnter={() => preload(item ? (item.folder ? 'explorer' : 'editor') : id)}
              onPointerDown={(e) => {
                pointer.current = e.pointerType
                press.current =
                  e.pointerType !== 'mouse' && e.isPrimary
                    ? { icon: e.currentTarget, x: e.clientX, y: e.clientY, moving: false }
                    : undefined
              }}
              onPointerMove={lift}
              onPointerUp={(e) => {
                const moved = press.current?.moving
                put()
                if (!moved) return
                const under = document
                  .elementsFromPoint(e.clientX, e.clientY)
                  .find((x) => x.closest('.shortcut') && !e.currentTarget.contains(x))
                drop([id], item ? [id] : [], e.clientX, e.clientY, folderAt(under))
              }}
              onPointerCancel={put}
              onClick={(e) => {
                // Keyboard, touch and pen open at once, the mouse selects first.
                if (e.detail === 0 || pointer.current !== 'mouse') open()
                select(
                  !e.ctrlKey && !e.metaKey
                    ? [id]
                    : selected.includes(id)
                      ? selected.filter((k) => k !== id)
                      : [...selected, id],
                )
              }}
              onDoubleClick={() => {
                if (pointer.current === 'mouse') open()
              }}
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
    </div>
  )
}
export const Workspace = memo(function Workspace() {
  const os = useDesk()
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      // Whoever moves on with Tab into a window behind the others gets to see it
      if (e.key === 'Tab')
        return void setTimeout(() => {
          const pid = document.activeElement?.closest<HTMLElement>('.window')?.dataset.pid
          if (pid) os.focus(pid)
        })
      if (document.querySelector('dialog') || !e.altKey || e.ctrlKey) return
      if (editable(e.target) && e.key !== 'F4') return
      const p = os.processes.findLast((p) => !p.min && p.workspace === os.workspace)
      if (!p) return
      if (e.key === 'F4') {
        e.preventDefault()
        void os.close(p.pid)
      }
      if (e.key?.startsWith('Arrow')) {
        e.preventDefault()
        const side = e.key.slice(5).toLowerCase()
        os.patch(p.pid, side === 'down' ? { min: true } : dock(p, side === 'up' ? 'max' : side, area()))
      }
    }
    // A click into an iframe reaches this page only as a loss of focus.
    const blur = () =>
      setTimeout(() => {
        const pid = document.activeElement?.matches('iframe')
          ? document.activeElement.closest<HTMLElement>('.window')?.dataset.pid
          : undefined
        if (!pid) return
        os.focus(pid)
        if (os.menus) os.put({ menus: undefined })
      })
    window.addEventListener('keydown', keys)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', keys)
      window.removeEventListener('blur', blur)
    }
  }, [])
  return (
    <div className="work">
      <Icons />
      <Snap />
      <Windows />
    </div>
  )
})
