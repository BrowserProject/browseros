import { maxFile, type Config, type State } from '../contracts/index.ts'
import { local } from '../core/local.ts'
import { api } from '../sync/index.ts'
import { plain } from '../../apps/system/files.ts'
const marker = 'browser-data'
/** A frame of the browser origin without a window. Resolves with its last word. */
function helper(origin: string, path: string, time: number) {
  let cancel = () => {}
  const answer = new Promise<{ type: string; cold?: boolean }>((resolve) => {
    const frame = document.createElement('iframe')
    frame.hidden = true
    frame.title = 'Browser Lite im Hintergrund'
    frame.src = origin + path
    const end = (data: { type: string }) => {
      clearTimeout(timer)
      window.removeEventListener('message', receive)
      frame.remove()
      resolve(data)
    }
    cancel = () => end({ type: 'cancelled' })
    const timer = setTimeout(() => end({ type: 'timeout' }), time)
    function receive(e: MessageEvent) {
      if (e.origin !== origin || e.source !== frame.contentWindow) return
      if (e.data?.type === 'ready') frame.contentWindow!.postMessage({ type: 'clear' }, origin)
      else if (e.data?.type) end(e.data)
    }
    window.addEventListener('message', receive)
    document.body.append(frame)
  })
  return { answer, cancel }
}
/** After the end of a session: deletes everything Browser Lite keeps in this browser. */
export async function forgetBrowser(c: Config) {
  if (!c.engine || !local.get(marker)) return
  if ((await helper(c.browser, '/clear', 30000).answer).type === 'cleared') local.remove(marker)
}
type Device = Navigator & {
  deviceMemory?: number
  connection?: { saveData?: boolean; effectiveType?: string }
  getBattery?: () => Promise<{ charging: boolean }>
}
/** Whether some 16 MB ahead of time are welcome here. */
export function mayPreload(n: Device = navigator) {
  const { saveData, effectiveType = '4g' } = n.connection || {}
  return (
    n.onLine &&
    !saveData &&
    effectiveType === '4g' &&
    (n.deviceMemory ?? 8) >= 4 &&
    n.hardwareConcurrency >= 4 &&
    Math.min(screen.width, screen.height) >= 600 &&
    window.crossOriginIsolated
  )
}
/** Whether half a minute of work for the engine goes unnoticed here, and helps: only Chromium compiles by use. */
export async function mayWarm(n: Device = navigator) {
  if (!('userAgentData' in n) || !mayPreload(n) || (n.deviceMemory ?? 8) < 8 || n.hardwareConcurrency < 6)
    return false
  return (await n.getBattery?.().catch(() => null))?.charging !== false
}
/** How long an engine without a window goes on running, 0 on small devices. */
export const keepTime = (n: Device = navigator) =>
  (n.deviceMemory ?? 8) < 4 || Math.min(screen.width, screen.height) < 600
    ? 0
    : (n.deviceMemory ?? 8) < 8
      ? 60000
      : 300000
/**
 * How many engines run at the same time. Each takes several hundred megabytes, and too many end the tab with the whole
 * desktop in it (iPhone) or one of the engines (Safari on a Mac with three of them).
 */
export function mostEngines(n: Device = navigator) {
  if (keepTime(n) === 0) return 1
  // Safari names no memory
  return n.deviceMemory ? (n.deviceMemory < 8 ? 2 : 4) : /Firefox/.test(n.userAgent) ? 4 : 2
}
/** What a window does with its engine. */
export type Owner = {
  pid: string
  ready: () => void
  /** The engine ended the moment the window took it over: it needs a new one. */
  lost: () => void
  /** Another window got its place. */
  ended: () => void
  receive: (type: string, data: Record<string, unknown>) => void
  answer: (type: string, data: Record<string, unknown>) => Promise<unknown>
}
const live = new Set<Engine>()
// The open desktop, as long as Browser Lite is installed. Without it no engine outlives its window.
let desk: { readonly state: State } | undefined
const parked = () => [...live].find((e) => !e.owner)
const used = () => [...live].filter((e) => e.owner)
export const hasRoom = () => used().length < mostEngines()
const oldest = () => (hasRoom() ? undefined : used().sort((a, b) => a.seen - b.seen)[0])
/** The window that would lose its engine to another one. */
export const nextToEnd = () => oldest()?.owner?.pid
/** Makes room for the engine of another window. The pages of the one that ends come back later. */
export function endOldest() {
  const engine = oldest()
  if (!engine) return
  const { owner } = engine
  engine.owner = undefined
  engine.end()
  owner?.ended()
}
/** What an engine keeps from its start to its end. */
const values = ({ id, settings }: State) => ({
  account: id,
  languages: Array.from(new Set([settings.locale, ...navigator.languages])),
  timezone: settings.timezone,
  maxFile,
})
/**
 * One frame with Browser Lite. It lies in a window or, with a running engine, out of sight until the next
 * window takes it over. Only `moveBefore` moves a frame without loading it again.
 */
export class Engine {
  readonly id = crypto.randomUUID()
  readonly frame = document.createElement('iframe')
  readonly origin: string
  readonly start: string
  owner?: Owner
  ready = false
  /** When its window was in use last. */
  seen = performance.now()
  private timer = 0
  private warm: boolean
  private service?: string
  constructor(state: State, service?: string, warm = false) {
    this.service = service
    this.warm = warm
    this.origin = service ? state.config.privateBrowser : state.config.browser
    this.start = JSON.stringify({ private: !!service, ...values(state) })
    this.frame.title = 'Browser Lite'
    this.frame.allow =
      'cross-origin-isolated; fullscreen; autoplay; picture-in-picture; clipboard-read; clipboard-write; camera; microphone; display-capture; geolocation; gamepad; accelerometer; gyroscope; magnetometer'
    this.frame.src = this.origin
    if (!service) local.set(marker, '1')
    window.addEventListener('message', this)
    live.add(this)
  }
  post(type: string, data: object = {}) {
    if (type === 'focused') this.seen = performance.now()
    if (this.ready) this.frame.contentWindow?.postMessage({ type, ...data }, this.origin)
  }
  async handleEvent(e: MessageEvent) {
    if (e.origin !== this.origin || e.source !== this.frame.contentWindow || !e.data) return
    const { type, id, ...data } = e.data
    if (id) {
      const reply = (data: object) => this.frame.contentWindow?.postMessage({ id, ...data }, this.origin)
      try {
        reply({
          result: await (type === 'ticket'
            ? api('ticket', { pid: this.id, service: this.service })
            : this.owner?.answer(type, data)),
        })
      } catch (e) {
        reply({ error: plain(e) })
      }
    } else if (type === 'ready') {
      // Also after the page loaded itself again
      this.ready = true
      this.post('start', { ...JSON.parse(this.start), parked: !this.owner, warm: this.warm })
      this.owner?.ready()
    } else if (type === 'gone') {
      this.ready = false
      if (this.owner) this.owner.lost()
      else this.end()
    } else if (this.owner) this.owner.receive(type, data)
    else if (type === 'unsupported') this.end()
  }
  /** Puts the frame into a window, before the element `at`. */
  enter(at: Element, owner: Owner) {
    clearTimeout(this.timer)
    this.owner = owner
    this.warm = false
    this.seen = performance.now()
    const { frame } = this
    frame.style.cssText = ''
    if (frame.isConnected) at.parentNode!.moveBefore(frame, at)
    else at.before(frame)
    if (this.ready) owner.ready()
  }
  /** The window closes: the engine waits for the next one, or ends. */
  leave() {
    const time = desk && !this.service && this.ready && !parked() ? keepTime() : 0
    this.owner = undefined
    this.frame.hidden = false
    if (!time || !this.rest(time)) return this.end()
    this.post('park')
  }
  /** Out of sight for at most `time`. False where the browser cannot move a frame. */
  rest(time: number) {
    if (!('moveBefore' in Element.prototype)) return false
    let lot = document.getElementById('lite')
    if (!lot) {
      lot = document.createElement('div')
      lot.id = 'lite'
      lot.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;z-index:-1'
      document.body.append(lot)
    }
    // Only a frame with a place on the screen paints, and the warm-up has to
    lot.hidden = !this.warm
    this.frame.style.cssText = 'border:0;width:900px;height:640px'
    if (this.frame.isConnected) lot.moveBefore(this.frame, null)
    else lot.append(this.frame)
    this.wait(time)
    return true
  }
  wait(time: number) {
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.end(), time)
  }
  end() {
    clearTimeout(this.timer)
    window.removeEventListener('message', this)
    this.frame.remove()
    if (live.delete(this)) void api('disconnect', { pid: this.id }).catch(() => {})
  }
}
/** The engine for a new window: the one that waits, if it fits, else a new one. None when there are too many. */
export function takeEngine(state: State, service?: string) {
  if (!hasRoom()) return
  const waiting = service ? undefined : parked()
  if (waiting && waiting.start === JSON.stringify({ private: false, ...values(state) })) return waiting
  waiting?.end()
  return new Engine(state, service)
}
/** Calls back when nobody touched the desktop for a while, and at once when somebody does. */
function watchQuiet(change: (quiet: boolean) => void, over: () => boolean) {
  let last = performance.now(),
    quiet = false,
    timer = 0
  const events = ['pointermove', 'pointerdown', 'keydown', 'wheel']
  const check = () => {
    if (over()) return end()
    const now =
      performance.now() - last > 10000 &&
      document.visibilityState === 'visible' &&
      // Whoever works in an app with a frame of its own is not seen from here
      document.activeElement?.tagName !== 'IFRAME' &&
      ![...document.querySelectorAll<HTMLMediaElement>('video,audio')].some((m) => !m.paused)
    if (now !== quiet) change((quiet = now))
    // Before that nothing can be new until the 10 seconds are over
    const left = last + 10000 - performance.now()
    timer = window.setTimeout(check, quiet ? 1000 : left > 0 ? left + 50 : 10000)
  }
  const touch = () => {
    last = performance.now()
    if (quiet) change((quiet = false))
  }
  for (const name of events) window.addEventListener(name, touch, { capture: true, passive: true })
  const end = () => {
    clearTimeout(timer)
    for (const name of events) window.removeEventListener(name, touch, { capture: true })
  }
  timer = window.setTimeout(check, 10000)
  return end
}
/**
 * Everything that makes Browser Lite start faster before somebody opens it: loads its files while nothing
 * else happens, lets the engine run once per version so that the browser keeps its compiled code, and
 * starts it when the pointer reaches its icon. Returns the function that ends all of it.
 */
export function preloadBrowser(os: { readonly state: State }) {
  const c = os.state.config
  if (!c.engine) return () => {}
  desk = os
  let stop = () => {},
    idle = 0,
    cold = false,
    loaded = !!local.get(marker),
    near = 0
  const run = async () => {
    if (document.visibilityState !== 'visible') return
    const load = helper(c.browser, '/preload', 600000)
    stop = load.cancel
    const answer = await load.answer
    if (answer.type !== 'preloaded') return
    loaded = true
    cold = !!answer.cold
    if (!cold || !(await mayWarm()) || desk !== os) return
    let warming: Engine | undefined
    stop = watchQuiet(
      (quiet) => {
        if (warming) warming.post('quiet', { value: quiet })
        else if (quiet && !live.size) {
          warming = new Engine(os.state, undefined, true)
          if (!warming.rest(keepTime() + 180000)) warming.end()
        }
      },
      // A window took it, or its time is up
      () => !!warming && (!!warming.owner || !live.has(warming)),
    )
  }
  const timer = mayPreload()
    ? setTimeout(() => {
        if (window.requestIdleCallback) idle = window.requestIdleCallback(() => void run())
        else void run()
      }, 8000)
    : 0
  const over = (e: Event) => {
    clearTimeout(near)
    const button = (e.target as Element).closest?.('button')
    if ((button?.title || button?.textContent)?.trim() !== 'Browser Lite') return
    if (!loaded || !keepTime()) return
    parked()?.wait(keepTime())
    if (live.size) return
    // Not for a pointer on its way to something else
    near = window.setTimeout(() => {
      if (live.size || desk !== os) return
      const engine = new Engine(os.state)
      if (!engine.rest(30000)) engine.end()
    }, 80)
  }
  document.addEventListener('pointerover', over, { passive: true })
  document.addEventListener('focusin', over)
  return () => {
    desk = undefined
    clearTimeout(timer)
    clearTimeout(near)
    if (idle) window.cancelIdleCallback(idle)
    document.removeEventListener('pointerover', over)
    document.removeEventListener('focusin', over)
    stop()
    parked()?.end()
  }
}
