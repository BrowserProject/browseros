import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { catchKeys, installed, typed, useOS, type Props } from '../../apps/desktop/model.tsx'
import { useBack } from '../../apps/desktop/back.ts'
import { load } from '../../apps/system/files.ts'
import { ext, lineage, safeName } from '../files/index.ts'
import { api, ApiError } from '../sync/index.ts'
import type { Item } from '../contracts/index.ts'
import { lend, pass, taken, useFrame } from './frame.ts'
import { endOldest, hasRoom, mostEngines, nextToEnd, takeEngine, type Engine } from './lite.ts'
// The content security policy forbids the generated code zod would try first
z.config({ jitless: true })
const value = z.string().max(256000)
const text = z.string().max(160)
// Characters. Larger work has to be saved
const maxDraft = 4_000_000
const message = z.object({
  id: z.uuid(),
  v: z.literal(1),
  method: text,
  params: z.record(z.string(), z.unknown()),
})
/** Stable codes for the apps (docs/apps.md). */
function code(e: unknown) {
  if (e instanceof z.ZodError) return 'INVALID'
  if (e instanceof ApiError)
    return e.status === 413 ? 'QUOTA' : e.status === 404 ? 'REVOKED' : e.status < 500 ? 'DENIED' : 'FAILED'
  const { message } = e as Error
  // fetch failed, or the file waits in this browser for the connection
  if (e instanceof TypeError || message.startsWith('Lokal vorgemerkt')) return 'OFFLINE'
  return /^[A-Z_]+$/.test(message) ? message : 'FAILED'
}
/** Stands in for a frame that has nothing to show. The frame itself stays and may still answer. */
function Trouble({ text, actions }: { text: string; actions: [string, () => void][] }) {
  return (
    <div className="empty" role="alert">
      <p>{text}</p>
      {actions.map(([label, run]) => (
        <button key={label} onClick={run}>
          {label}
        </button>
      ))}
    </div>
  )
}
export function Runtime({ p }: Props) {
  const os = useOS(),
    [run, again] = useState(0),
    r = installed(os.state).find((r) => r.manifest.id === p.app)
  return r ? (
    <Host p={p} key={r.hash + run} restart={() => again(run + 1)} />
  ) : (
    <div className="empty">App nicht verfügbar</div>
  )
}
function Host({ p, restart }: Props & { restart: () => void }) {
  const os = useOS()
  const frame = useRef<HTMLIFrameElement>(null)
  const { live, visible, focused, dark, style } = useFrame(p, frame)
  const r = installed(os.state).find((r) => r.manifest.id === p.app)!
  const channel = useRef<MessagePort | null>(null)
  const offerFile = useRef<(id: string) => void>(() => {}),
    // Nobody can judge a question about a window that lies behind others
    offered = useRef('')
  // Gives the app another 15 seconds for its answer to the question whether it still runs
  const patience = useRef(() => {})
  const now = useRef({ visible, focused, dark })
  now.current = { visible, focused, dark }
  useEffect(() => {
    channel.current?.postMessage({ event: 'visibility', value: visible })
  }, [visible])
  useEffect(() => {
    channel.current?.postMessage({ event: 'theme', value: dark ? 'dark' : 'light' })
  }, [dark])
  useEffect(() => {
    if (!focused) return
    channel.current?.postMessage({ event: 'activate', value: true })
    // After the window itself has taken it
    if (channel.current) queueMicrotask(() => lend(frame.current))
    if (offered.current) offerFile.current(offered.current)
  }, [focused])
  useEffect(() => {
    const save = () => {
      if (document.hidden) channel.current?.postMessage({ event: 'save' })
    }
    document.addEventListener('visibilitychange', save)
    return () => document.removeEventListener('visibilitychange', save)
  }, [])
  useEffect(() => {
    if (p.file) offerFile.current(p.file)
  }, [p.file])
  const [nonce] = useState(() => crypto.randomUUID()),
    [error, fail] = useState(''),
    [waiting, wait] = useState(false)
  const url =
    os.state.config.apps +
    '/' +
    r.hash +
    '/' +
    r.manifest.entry +
    '#' +
    encodeURIComponent(JSON.stringify({ nonce, origin: location.origin }))
  useEffect(() => {
    let port: MessagePort | undefined,
      alive = true,
      loads = 0
    const handles = new Map<string, { id: string; write: boolean }>(),
      grants = new Set<string>()
    const iframe = frame.current!
    // Text from before a reload. The files it belongs to stay readable for the same version of the app
    const kept = Promise.resolve(p.draft && os.draft(p.pid)).then(
      (draft) => {
        if (!draft) return
        const { hash, files } = draft.rest as { hash: string; files: [string, string][] }
        if (hash === r.hash)
          for (const [handle, id] of files) {
            const item = live.current.state.items.find((i) => i.id === id)
            if (item && alive) open(item, false, handle)
          }
        return draft.text
      },
      () => undefined,
    )
    // A slow connection is no broken app: the frame goes on loading behind the question
    const timeout = setTimeout(() => wait(true), 12000)
    let next = 0,
      late = 0,
      pause = 5000
    patience.current = () => {
      clearTimeout(late)
      late = window.setTimeout(() => {
        late = 0
        // Browsers slow down what nobody sees
        if (now.current.visible && !document.hidden) wait(true)
      }, 15000)
    }
    /** Asks every 5 seconds, and less and less often while nobody uses the desktop. */
    const ping = () => {
      if (now.current.visible && !document.hidden && !late) {
        port?.postMessage({ event: 'ping' })
        patience.current()
      }
      next = window.setTimeout(ping, pause)
      pause = Math.min(60000, pause * 2)
    }
    const used = () => {
      if (!next || pause === 5000) return
      pause = 5000
      clearTimeout(next)
      next = window.setTimeout(ping, 1000)
    }
    window.addEventListener('pointerdown', used)
    window.addEventListener('blur', used)
    const grant = (s: string) => {
      grants.add(s)
      live.current.patch(p.pid, { grants: [...grants] })
    }
    function allowed(permission: string) {
      if (
        !alive ||
        !r.manifest.permissions.includes(permission) ||
        live.current.state.installed[p.app] !== r.hash
      )
        throw Error('DENIED')
    }
    function open(i: Item, write: boolean, handle: string = crypto.randomUUID()) {
      handles.set(handle, { id: i.id, write })
      grant(i.name)
      return { handle, name: i.name }
    }
    function offer(i: Item, write = false) {
      allowed('files.open')
      if (i.folder || lineage(live.current.state.items, i.id).some((i) => i.trash)) throw Error('DENIED')
      return open(i, write)
    }
    async function ask(message: string) {
      const ok = await live.current.ask({
        title: r.manifest.name + ' · ' + r.publisher,
        message,
        ok: 'Erlauben',
      })
      if (!ok || !alive) throw Error('CANCELLED')
    }
    let calls = 0,
      started = Date.now(),
      inflight = 0
    async function handle(method: string, a: Record<string, unknown>) {
      const os = live.current
      if (method === 'title') {
        os.patch(p.pid, { title: r.manifest.name + ' · ' + text.parse(a.title) })
        return
      }
      if (method === 'focus') return os.focus(p.pid)
      if (method === 'key') {
        if (now.current.focused) pass(a)
        return
      }
      if (method === 'dirty') {
        os.patch(p.pid, { dirty: z.boolean().parse(a.dirty) })
        return
      }
      if (method === 'keepDraft') {
        const draft = z.string().parse(a.text)
        if (draft.length > maxDraft) throw Error('QUOTA')
        os.keep(p.pid, () => ({
          text: draft,
          rest: { hash: r.hash, files: [...handles].map(([handle, { id }]) => [handle, id]) },
        }))
        return
      }
      if (method === 'draft') return (await kept) ?? null
      if (method === 'close') {
        await os.close(p.pid)
        return
      }
      if (method === 'get' || method === 'set') {
        allowed('storage.private')
        const key = text.parse(a.key)
        if (method === 'get')
          return Object.hasOwn(os.state.storage[p.app] || {}, key) ? os.state.storage[p.app][key] : null
        return os.act({
          type: 'storage',
          app: p.app,
          hash: r.hash,
          key,
          value: value.nullable().parse(a.value),
        })
      }
      if (method === 'open') {
        allowed('files.open')
        const suffixes = z.array(text).optional().parse(a.extensions)
        const list = os.state.items.filter(
          (i) =>
            !i.folder &&
            !i.trash &&
            (!suffixes || suffixes.includes(ext(i.name))) &&
            !lineage(os.state.items, i.id).some((v) => v.trash),
        )
        if (!list.length) throw Error('NO_FILES')
        const id = await os.ask({
          title: 'Datei für ' + r.manifest.name + ' freigeben',
          choices: list.map((i) => [
            i.id,
            lineage(os.state.items, i.id)
              .map((e) => e.name)
              .join(' / '),
          ]),
          ok: 'Öffnen',
        })
        const f = list.find((i) => i.id === id)
        if (!f || !alive) throw Error('CANCELLED')
        return offer(f)
      }
      if (method === 'saveAs') {
        allowed('files.save')
        const name = await os.ask({
          title: r.manifest.name + ' · In Dokumente speichern',
          input: text.parse(a.name),
          ok: 'Speichern',
        })
        if (!name || !alive) throw Error('CANCELLED')
        const res = await os.act(
          { type: 'write', parent: 'documents', name },
          new Blob([a.bytes instanceof ArrayBuffer ? a.bytes : z.string().parse(a.text)]),
        )
        const f = (await api<{ items: Item[] }>('state')).items.find((i) => i.id === res.id)
        return f && r.manifest.permissions.includes('files.open') ? offer(f, true) : res
      }
      if (['readText', 'read', 'write', 'writeText'].includes(method)) {
        const h = handles.get(text.parse(a.handle)),
          f = os.state.items.find((i) => i.id === h?.id)
        if (!h || !f || lineage(os.state.items, f.id).some((i) => i.trash)) throw Error('REVOKED')
        if (method.startsWith('read')) {
          allowed('files.open')
          const b = await load(f)
          return method === 'readText'
            ? { text: await b.text(), revision: f.rev }
            : { bytes: await b.arrayBuffer(), revision: f.rev }
        }
        allowed('files.save')
        if (!h.write) {
          await ask('Änderungen an „' + f.name + '“ erlauben?')
          h.write = true
          grant('Schreiben · ' + f.name)
        }
        const blob = new Blob([
          method === 'writeText' ? z.string().parse(a.text) : z.instanceof(ArrayBuffer).parse(a.bytes),
        ])
        const result = await os.act(
          { type: 'write', id: f.id, rev: z.number().int().parse(a.ifRevision) },
          blob,
        )
        if (result.conflict) throw Error('CONFLICT')
        return { revision: result.rev }
      }
      if (method === 'notify') {
        allowed('notifications.show')
        if (!grants.has('Mitteilungen')) await ask('Benachrichtigungen erlauben?')
        grant('Mitteilungen')
        os.notify(r.manifest.name + ' · ' + text.parse(a.text), true)
        return
      }
      if (method === 'clipboard') {
        allowed('clipboard.writeText')
        await ask('Text in die Zwischenablage kopieren?')
        return navigator.clipboard.writeText(value.parse(a.text))
      }
      if (method === 'service') {
        allowed('services.request')
        const name = text.parse(a.name)
        await ask('Privaten Dienst ' + name + ' einmal lesen?')
        return api('service', { id: p.app, name })
      }
      throw Error('UNSUPPORTED')
    }
    function attach(e: MessageEvent) {
      if (
        port ||
        !alive ||
        e.source !== iframe.contentWindow ||
        e.origin !== 'null' ||
        e.data?.nonce !== nonce ||
        e.data.v !== 1 ||
        !e.ports[0]
      )
        return
      port = e.ports[0]
      channel.current = port
      port.postMessage({ event: 'theme', value: now.current.dark ? 'dark' : 'light' })
      port.postMessage({ event: 'visibility', value: now.current.visible })
      if (now.current.focused) {
        port.postMessage({ event: 'activate', value: true })
        lend(iframe)
      }
      clearTimeout(timeout)
      wait(false)
      live.current.patch(p.pid, { ready: true })
      // Only an SDK that says so answers the question whether the app still runs
      if (e.data.ping === true) next = window.setTimeout(ping, 5000)
      port.onmessage = async (e) => {
        if (e.data === 'pong') {
          clearTimeout(late)
          late = 0
          wait(false)
          return
        }
        const parsed = message.safeParse(e.data)
        if (!parsed.success || !alive) return
        if (Date.now() - started > 1000) {
          calls = 0
          started = Date.now()
        }
        const { id, method, params } = parsed.data
        if (++calls > 100 || inflight >= 4) {
          port?.postMessage({ id, error: 'LIMIT' })
          return
        }
        inflight++
        try {
          const result = await handle(method, params)
          // Bytes move to the app instead of being copied
          const { bytes } = (result || {}) as { bytes?: ArrayBuffer }
          if (alive) port?.postMessage({ id, result }, bytes ? [bytes] : [])
        } catch (e) {
          port?.postMessage({ id, error: code(e) })
        } finally {
          inflight--
        }
      }
      offerFile.current = (id) => {
        const file = live.current.state.items.find((i) => i.id === id)
        offered.current = now.current.focused ? '' : id
        if (file && now.current.focused && r.manifest.permissions.includes('files.open'))
          void ask('„' + file.name + '“ zum Lesen freigeben?')
            .then(() => port?.postMessage({ event: 'file', value: offer(file) }))
            .catch(() => {})
      }
      void kept.then(() => {
        const { file } = live.current.processes.find((t) => t.pid === p.pid) || {}
        if (file && ![...handles.values()].some((h) => h.id === file)) offerFile.current(file)
      })
    }
    window.addEventListener('message', attach)
    os.patch(p.pid, { ready: false })
    iframe.onload = () => {
      if (++loads > 1) {
        alive = false
        port?.close()
        fail('Navigation hat die Sitzung beendet')
      }
    }
    iframe.src = url
    return () => {
      alive = false
      port?.close()
      clearTimeout(timeout)
      clearTimeout(next)
      clearTimeout(late)
      window.removeEventListener('pointerdown', used)
      window.removeEventListener('blur', used)
      handles.clear()
      window.removeEventListener('message', attach)
    }
  }, [])
  if (error) return <Trouble text={error} actions={[['Neu starten', restart]]} />
  return (
    <>
      {waiting && (
        <Trouble
          text={r.manifest.name + ' antwortet nicht.'}
          actions={[
            [
              'Weiter warten',
              () => {
                patience.current()
                wait(false)
              },
            ],
            ['Neu starten', restart],
          ]}
        />
      )}
      <iframe
        ref={frame}
        hidden={waiting}
        style={style}
        sandbox="allow-scripts"
        title={r.manifest.name}
        allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-write 'none'"
      />
    </>
  )
}
const types: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.mov': 'video/quicktime',
  ...Object.fromEntries(['png', 'jpeg', 'gif', 'webp', 'avif', 'bmp'].map((e) => ['.' + e, 'image/' + e])),
  ...Object.fromEntries(['mp4', 'webm'].map((e) => ['.' + e, 'video/' + e])),
  ...Object.fromEntries(['wav', 'ogg'].map((e) => ['.' + e, 'audio/' + e])),
}
/** Whether a file fits the accept attribute of a page's field. */
export function accepted(name: string, accept: string) {
  const list = accept
      .toLowerCase()
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    type = types[ext(name)] || ''
  return (
    !list.length ||
    list.some((a) =>
      a[0] === '.' ? ext(name) === a : a.endsWith('/*') ? type.startsWith(a.slice(0, -1)) : type === a,
    )
  )
}
const page = z.url({ protocol: /^https?$/ }).max(2000)
export function Browser({ p }: Props) {
  const os = useOS(),
    c = os.state.config,
    { settings } = os.state,
    place = useRef<HTMLSpanElement>(null),
    frame = useRef<HTMLIFrameElement>(null),
    engine = useRef<Engine>(undefined)
  const { live, visible, focused, dark, style } = useFrame(p, frame)
  const [failed, fail] = useState(false),
    [run, again] = useState(0),
    // Other windows use all the engines this device can run
    [full, wait] = useState(false),
    windows = os.processes.length,
    // How often the back button of the device does something in there
    [steps, allow] = useState(0)
  const now = useRef({ visible, focused, dark })
  now.current = { visible, focused, dark }
  const post = (type: string, data?: object) => engine.current?.post(type, data)
  const [held] = useState(() => typed.get(p.pid) || [])
  /** Gives the keyboard to the page in the frame and says what it missed. */
  const hand = () => {
    if (!engine.current?.ready) return []
    if (now.current.focused) lend(frame.current, !!held.length)
    return held.splice(0)
  }
  // Before the next key can arrive
  useLayoutEffect(() => {
    typed.delete(p.pid)
    return catchKeys(
      () => (now.current.focused ? frame.current : undefined),
      (key) => {
        held.push(key)
        const list = hand()
        if (list.length) post('keys', { list })
      },
    )
  }, [])
  // A layout effect: its end comes before React takes the window with the frame out of the page
  useLayoutEffect(() => {
    if (!c.engine) return
    let alive = true
    const timeout = setTimeout(() => fail(true), 25000)
    async function answer(type: string, a: Record<string, unknown>) {
      const os = live.current
      if (type === 'download') {
        const blob = z.instanceof(Blob).parse(a.blob)
        const name = safeName(String(a.name || 'Download'))
        return os.act({ type: 'write', name, parent: 'downloads' }, blob)
      }
      if (type === 'files') {
        const list = os.state.items.filter(
          (i) =>
            !i.folder &&
            accepted(i.name, String(a.accept || '')) &&
            !lineage(os.state.items, i.id).some((v) => v.trash),
        )
        if (!list.length) {
          os.notify('Keine passende Datei in BrowserOS.')
          return null
        }
        const id = await os.ask({
          title: 'Datei hochladen',
          message: 'Die Website im Browser erhält eine Kopie der Datei.',
          choices: list.map((i) => [
            i.id,
            lineage(os.state.items, i.id)
              .map((e) => e.name)
              .join(' / '),
          ]),
          ok: 'Hochladen',
        })
        const item = list.find((i) => i.id === id)
        return item && [new File([await load(item)], item.name, { type: types[ext(item.name)] })]
      }
      throw Error('Unbekannte Anfrage')
    }
    async function receive(type: string, a: Record<string, unknown>) {
      const os = live.current,
        { bookmarks } = os.state.settings
      switch (type) {
        case 'unsupported':
          clearTimeout(timeout)
          break
        case 'focus':
          os.focus(p.pid)
          // The page holds back what is typed there until it has what was typed here
          if (engine.current?.ready) post('keys', { list: held.splice(0) })
          break
        case 'back':
          allow(Math.max(0, Math.min(20, Number(a.steps) || 0)))
          break
        case 'key':
          if (now.current.focused) pass(a)
          break
        case 'title': {
          const title = a.title ? String(a.title).slice(0, 120) + ' – Browser Lite' : undefined
          if (os.processes.find((t) => t.pid === p.pid)?.title !== title) os.patch(p.pid, { title })
          break
        }
        case 'dirty':
          os.patch(p.pid, { dirty: a.value === true })
          break
        case 'open': {
          const item = os.state.items.find((i) => i.id === a.file)
          if (item) os.open(item)
          break
        }
        case 'bookmark': {
          const url = page.safeParse(a.url)
          if (p.service || !url.success) return
          const rest = bookmarks.filter((b) => b !== url.data)
          await os.set({ bookmarks: (a.remove ? rest : [url.data, ...rest]).slice(0, 100) })
        }
      }
    }
    // After a reload the windows in front go first
    const front = os.processes.filter((t) => t.app === 'browser').slice(-mostEngines()),
      own = run || front.some((t) => t.pid === p.pid) ? takeEngine(os.state, p.service) : undefined
    engine.current = own
    wait(!own)
    if (!own) return clearTimeout(timeout)
    frame.current = own.frame
    /** Its pages end with what was typed there. */
    const gone = () => {
      allow(0)
      live.current.patch(p.pid, { dirty: false })
    }
    own.enter(place.current!, {
      pid: p.pid,
      answer,
      receive: (type, a) => {
        if (alive) void receive(type, a)
      },
      lost() {
        gone()
        again(run + 1)
      },
      ended() {
        gone()
        engine.current = undefined
        frame.current = null
        clearTimeout(timeout)
        fail(false)
        wait(true)
      },
      ready() {
        clearTimeout(timeout)
        fail(false)
        const { bookmarks, accent } = live.current.state.settings,
          others = live.current.processes.filter((t) => t.app === 'browser' && !t.service),
          keys = hand()
        own.post('open', {
          // Each window has tabs of its own. A new one goes on with those of the last window
          window: p.pid,
          windows: others.map((t) => t.pid),
          first: !others.some((t) => t.started < p.started),
          bookmarks: p.service ? [] : bookmarks,
          accent,
          ...now.current,
          taken: taken(frame.current),
          keys,
        })
      },
    })
    return () => {
      alive = false
      clearTimeout(timeout)
      if (engine.current) own.leave()
      engine.current = undefined
    }
  }, [run])
  // A window has closed
  useEffect(() => {
    if (full && hasRoom()) again(run + 1)
  }, [windows])
  useBack(p.pid, steps, () => post('back'))
  useEffect(() => post('theme', { dark, accent: settings.accent }), [dark, settings.accent])
  useEffect(() => post('visible', { value: visible }), [visible])
  useEffect(() => {
    post('focused', { value: focused, taken: taken(frame.current) })
    const list = hand()
    if (list.length) post('keys', { list })
  }, [focused])
  useEffect(() => {
    if (!p.service) post('bookmarks', { list: settings.bookmarks })
  }, [settings.bookmarks])
  useLayoutEffect(() => {
    if (!frame.current) return
    frame.current.hidden = failed
    frame.current.style.height = style?.height || ''
  }, [failed, style?.height, run])
  if (!c.engine) return <div className="empty">Browser Lite ist auf diesem Server nicht eingerichtet.</div>
  return (
    <>
      {full && (
        <Trouble
          text={
            mostEngines() === 1
              ? 'Auf diesem Gerät läuft immer nur ein Browserfenster.'
              : 'Auf diesem Gerät laufen höchstens ' + mostEngines() + ' Browserfenster gleichzeitig.'
          }
          actions={[
            [
              'Hier weitermachen',
              async () => {
                const pid = nextToEnd(),
                  other = os.processes.find((t) => t.pid === pid)
                if (
                  other?.dirty &&
                  !(await os.ask({
                    title: 'Das andere Browserfenster beenden?',
                    message: `In „${other.title || 'Browser Lite'}“ hast du etwas eingegeben. Es geht verloren, wenn du hier weitermachst.`,
                    ok: 'Hier weitermachen',
                  }))
                )
                  return
                endOldest()
                again(run + 1)
              },
            ],
          ]}
        />
      )}
      {failed && (
        <Trouble
          text="Das Browserfenster lädt nicht. Prüfe die Internetverbindung."
          actions={[
            ['Weiter warten', () => fail(false)],
            [
              'Neu laden',
              () => {
                fail(false)
                again(run + 1)
              },
            ],
          ]}
        />
      )}
      <span ref={place} hidden />
    </>
  )
}
export function Private() {
  const os = useOS()
  return (
    <div className="pad scroll">
      <h2>Private Dienste</h2>
      {!os.state.services.length && <p>Für dieses Konto sind keine Tailscale-Dienste freigegeben.</p>}
      {os.state.services.map((name) => (
        <div className="row card" key={name}>
          <span className="grow">{name}</span>
          <button
            className="primary"
            onClick={async () => {
              if (!os.state.installed.browser) return os.notify('Bitte zuerst Browser Lite installieren.')
              if (
                await os.ask({
                  title: 'Privaten Dienst öffnen?',
                  message: 'Browser Lite erhält für dieses Fenster Zugriff auf ' + name + '.',
                  ok: 'Verbinden',
                })
              )
                os.launch({ app: 'browser', service: name })
            }}
          >
            In Browser Lite öffnen
          </button>
        </div>
      ))}
      {os.processes
        .filter((p) => p.service)
        .map((p) => (
          <button key={p.pid} onClick={() => os.close(p.pid, true)}>
            {p.service} trennen
          </button>
        ))}
    </div>
  )
}
