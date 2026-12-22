import type { Box, Layout, Launch } from '../contracts/index.ts'
/**
 * x, y, w and h are what the user chose. On a screen that is too small for it a window shows as `placed()`
 * says and gets its own size back when there is room again.
 */
export type Process = Layout & {
  pid: string
  started: number
  title?: string
  min?: boolean
  /** Snapped to an edge or corner, see snap(). `restore` is the size before that. */
  side?: string
  restore?: Box
  /** Key of the unsaved text that this browser keeps for the window. */
  draft?: string
  dirty?: boolean
  ready?: boolean
  grants?: string[]
  workspace: number
}
export type Screen = { w: number; h: number }
export function fit(b: Box, s: Screen): Box {
  const w = Math.min(s.w, Math.max(300, b.w)),
    h = Math.min(s.h, Math.max(200, b.h))
  return { w, h, x: Math.max(0, Math.min(b.x, s.w - w)), y: Math.max(0, Math.min(b.y, s.h - h)) }
}
export function spawn(l: Launch, s: Screen, count: number, w: number, h: number, workspace = 0): Process {
  const delta = (count % 6) * 24
  return {
    ...l,
    ...fit({ w, h, x: Math.round((s.w - w) / 2) + delta, y: Math.round((s.h - h) / 2) + delta }, s),
    workspace,
    pid: crypto.randomUUID(),
    started: Date.now(),
  }
}
export function snap(side: string, s: Screen): Box {
  const w = side === 'max' ? s.w : Math.floor(s.w / 2),
    h = side.includes('top') || side.includes('bottom') ? Math.floor(s.h / 2) : s.h
  return { x: side.includes('right') ? s.w - w : 0, y: side.includes('bottom') ? s.h - h : 0, w, h }
}
/** Changes to a window that is put to `side`, and back from there. */
export const dock = (p: Process, side: string, s: Screen): Partial<Process> => ({
  ...snap(side, s),
  max: side === 'max',
  side: side === 'max' ? undefined : side,
  restore: p.restore || { x: p.x, y: p.y, w: p.w, h: p.h },
})
export const undock = (p: Process): Partial<Process> => ({
  ...p.restore,
  max: false,
  side: undefined,
  restore: undefined,
})
const same = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
const boxes = new WeakMap<Process, { s: Screen; box: Box }>()
/** Where a window is on this screen. The same object as long as neither changes. */
export function placed(p: Process, s: Screen): Box {
  const known = boxes.get(p)
  if (known && known.s.w === s.w && known.s.h === s.h) return known.box
  const next = p.max || p.side ? snap(p.max ? 'max' : p.side!, s) : fit(p, s),
    box = known && same(known.box, next) ? known.box : next
  boxes.set(p, { s, box })
  return box
}
export function focus(list: Process[], pid: string) {
  const p = list.find((x) => x.pid === pid)
  if (!p || (p === list.at(-1) && !p.min)) return list
  return [...list.filter((x) => x !== p), p.min ? { ...p, min: false } : p]
}
type Saved = Layout & Partial<Pick<Process, 'pid' | 'workspace' | 'min' | 'side' | 'draft'>>
/** Windows for a workspace, or with everything that only `device` can bring back. */
export function layout(list: Process[], s: Screen, device = false): Saved[] {
  return list
    .filter((p) => !p.service)
    .map((p) => {
      const { x, y, w, h } = p.max || (device && p.side) ? p.restore || p : device ? p : placed(p, s)
      return {
        app: p.app,
        file: p.file,
        folder: p.folder,
        x: x / s.w,
        y: y / s.h,
        w: w / s.w,
        h: h / s.h,
        max: p.max,
        ...(device && {
          pid: p.pid,
          workspace: p.workspace,
          min: p.min,
          side: p.side,
          draft: p.draft,
        }),
      }
    })
}
/** `workspace` counts for layouts that do not name one themselves. */
export function resume(saved: Saved[], s: Screen, workspace = 0): Process[] {
  return saved
    .slice(0, 24)
    .filter((p) => !p.service)
    .map((p, i) => {
      const box = { x: p.x * s.w, y: p.y * s.h, w: p.w * s.w, h: p.h * s.h },
        side = p.max ? 'max' : p.side
      return {
        ...p,
        ...(side ? { ...snap(side, s), restore: box } : box),
        workspace: p.workspace ?? workspace,
        // Apps may keep something for this window
        pid: p.pid || crypto.randomUUID(),
        // One of them is the oldest
        started: Date.now() + i,
      }
    })
}
/** Box of a window after its edge or corner `dir` (n, se, …) was dragged by dx/dy. */
export function resize(b: Box, dir: string, dx: number, dy: number, s: Screen): Box {
  const x = dir.includes('w') ? Math.min(b.x + b.w - 300, Math.max(0, b.x + dx)) : b.x
  const y = dir.includes('n') ? Math.min(b.y + b.h - 200, Math.max(0, b.y + dy)) : b.y
  return fit(
    {
      x,
      y,
      w: Math.min(s.w - x, b.w + b.x - x + (dir.includes('e') ? dx : 0)),
      h: Math.min(s.h - y, b.h + b.y - y + (dir.includes('s') ? dy : 0)),
    },
    s,
  )
}
/** Snap area for a pointer at x/y, or '' away from the edges. */
export function edge(x: number, y: number, s: Screen) {
  const side = x < 14 ? 'left' : x > s.w - 14 ? 'right' : ''
  return side ? side + (y < 70 ? 'top' : y > s.h - 70 ? 'bottom' : '') : y < 9 ? 'max' : ''
}
