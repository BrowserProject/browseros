import {
  Component,
  Suspense,
  lazy,
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import type { Process } from '../../packages/core/index.ts'
import { catchKeys, typed, useOS, type Props } from './model.tsx'
type Program = ComponentType<Props>
const tools = () => import('../system/tools.tsx'),
  system = () => import('../system/settings.tsx'),
  runtime = () => import('../../packages/runtime/host.tsx')
const sources: Record<string, () => Promise<Program>> = {
  explorer: () => import('../system/explorer.tsx').then((m) => m.Explorer),
  store: () => import('../system/store.tsx').then((m) => m.Store),
  editor: () => tools().then((m) => m.Editor),
  viewer: () => tools().then((m) => m.Viewer),
  player: () => tools().then((m) => m.Viewer),
  terminal: () => tools().then((m) => m.Terminal),
  calc: () => tools().then((m) => m.Calculator),
  settings: () => system().then((m) => m.SettingsApp),
  tasks: () => system().then((m) => m.Tasks),
  space: () => system().then((m) => m.Spaces),
  browser: () => runtime().then((m) => m.Browser),
  private: () => runtime().then((m) => m.Private),
  archive: () => import('../system/archive.tsx').then((m) => m.Archive),
  capture: () => import('../system/capture.tsx').then((m) => m.Capture),
}
const loaded = new Map<string, Program>(),
  loading = new Map<string, Promise<Program>>()
function load(app: string) {
  const id = sources[app] ? app : 'runtime'
  let job = loading.get(id)
  if (!job) {
    job = (sources[id] || (() => runtime().then((m) => m.Runtime)))().then((program) => {
      loaded.set(id, program)
      return program
    })
    job.catch(() => loading.delete(id))
    loading.set(id, job)
  }
  return job
}
/** Fetches the code of an app before it is opened. */
export const preload = (app: string) => void load(app).catch(() => {})
/** Fetches all apps one after the other while the browser has nothing else to do. */
export function preloadAll(more: boolean) {
  const connection = (navigator as { connection?: { saveData?: boolean } }).connection
  if (connection?.saveData) return
  const ids = [...Object.keys(sources), ...(more ? ['runtime'] : [])]
  const idle = window.requestIdleCallback || ((f: () => void) => setTimeout(f, 200))
  const next = () => {
    const id = ids.shift()
    if (id) void load(id).then(() => idle(next), Boolean)
  }
  idle(next)
}
const program = (app: string) =>
  loaded.get(sources[app] ? app : 'runtime') || lazy(async () => ({ default: await load(app) }))
class Boundary extends Component<{ children: ReactNode; retry: () => void }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const missing = /import|module|load/i.test(error.message)
    return (
      <div className="empty" role="alert">
        <p>
          {missing
            ? 'App konnte nicht geladen werden. Bitte Verbindung prüfen.'
            : 'App wurde angehalten. Bitte neu starten.'}
        </p>
        <button className="primary" onClick={this.props.retry}>
          Neu starten
        </button>
        {missing && <button onClick={() => location.reload()}>BrowserOS neu laden</button>}
      </div>
    )
  }
}
const place = new Set(['x', 'y', 'w', 'h', 'max', 'restore'])
const same = (a: Process, b: Process) =>
  Object.keys({ ...a, ...b }).every((k) => place.has(k) || a[k as keyof Process] === b[k as keyof Process])
function Loading({ p }: Props) {
  const os = useOS(),
    ref = useRef<HTMLDivElement>(null)
  // Before the next key can arrive
  useLayoutEffect(() => {
    // Only Browser Lite asks for these, its frame takes longer than anybody waits
    if (p.app !== 'browser') return
    const list = typed.get(p.pid) || []
    typed.set(p.pid, list)
    const front = () => os.processes.findLast((t) => !t.min && t.workspace === os.workspace)?.pid === p.pid
    return catchKeys(
      () => (front() ? ref.current : undefined),
      (key) => list.push(key),
    )
  }, [])
  return (
    <div className="loading" role="status" ref={ref}>
      <span>Wird geladen …</span>
    </div>
  )
}
/** App of a window. Does not render when the window only moves, changes its size or gets the focus. */
export const Content = memo(
  function Content({ p }: Props) {
    const [run, restart] = useState(() => ({ n: 0, App: program(p.app) }))
    return (
      <Boundary key={run.n} retry={() => restart({ n: run.n + 1, App: program(p.app) })}>
        <Suspense fallback={<Loading p={p} />}>
          <run.App p={p} />
        </Suspense>
      </Boundary>
    )
  },
  (a, b) => same(a.p, b.p),
)
