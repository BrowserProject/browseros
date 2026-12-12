import type { Box, Layout, Launch } from '../contracts/index.ts'
export type Process = Layout & {
  pid: string
  started: number
  title?: string
  min?: boolean
  restore?: Box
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
export function focus(list: Process[], pid: string) {
  const p = list.find((x) => x.pid === pid)
  return p ? [...list.filter((x) => x !== p), { ...p, min: false }] : list
}
export function layout(list: Process[], s: Screen): Layout[] {
  return list
    .filter((p) => !p.service)
    .map(({ app, file, folder, x, y, w, h, max }) => ({
      app,
      file,
      folder,
      x: x / s.w,
      y: y / s.h,
      w: w / s.w,
      h: h / s.h,
      max,
    }))
}
export function resume(saved: Layout[], s: Screen, workspace = 0): Process[] {
  return saved
    .slice(0, 24)
    .filter((p) => !p.service)
    .map((p) => ({
      ...p,
      ...fit({ x: p.x * s.w, y: p.y * s.h, w: p.w * s.w, h: p.h * s.h }, s),
      workspace,
      pid: crypto.randomUUID(),
      started: Date.now(),
    }))
}
