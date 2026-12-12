import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { useOS, installed, type Props } from '../../apps/desktop/model.tsx'
import { ext, lineage } from '../files/index.ts'
import { api, readFile } from '../sync/index.ts'
import type { Item } from '../contracts/index.ts'
const value = z.string().max(256000)
const text = z.string().max(160)
const message = z.object({
  id: z.uuid(),
  v: z.literal(1),
  method: text,
  params: z.record(z.string(), z.unknown()),
})
export function Runtime({ p }: Props) {
  const os = useOS(),
    r = installed(os.state).find((r) => r.manifest.id === p.app)
  return r ? <Host p={p} key={r.hash} /> : <div className="empty">App nicht verfügbar</div>
}
function Host({ p }: Props) {
  const os = useOS(),
    live = useRef(os)
  live.current = os
  const frame = useRef<HTMLIFrameElement>(null)
  const r = installed(os.state).find((r) => r.manifest.id === p.app)!
  const channel = useRef<MessagePort | null>(null)
  const offerFile = useRef<(id: string) => void>(() => {})
  const visible = !p.min && p.workspace === os.workspace
  const focused =
    visible && os.processes.filter((t) => t.workspace === os.workspace && !t.min).at(-1)?.pid === p.pid
  useEffect(() => {
    channel.current?.postMessage({ event: 'visibility', value: visible })
  }, [visible])
  useEffect(() => {
    channel.current?.postMessage({ event: 'theme', value: os.state.settings.theme })
  }, [os.state.settings.theme])
  useEffect(() => {
    if (focused) channel.current?.postMessage({ event: 'activate', value: true })
  }, [focused])
  useEffect(() => {
    if (p.file) offerFile.current(p.file)
  }, [p.file])
  const [nonce] = useState(() => crypto.randomUUID()),
    [error, fail] = useState('')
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
    const timeout = setTimeout(() => {
      if (!port) fail('App antwortet nicht')
    }, 12000)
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
    function offer(i: Item, write = false) {
      allowed('files.open')
      if (i.folder || lineage(live.current.state.items, i.id).some((i) => i.trash)) throw Error('DENIED')
      const handle = crypto.randomUUID()
      handles.set(handle, { id: i.id, write })
      grant(i.name)
      return { handle, name: i.name }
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
      if (method === 'dirty') {
        os.patch(p.pid, { dirty: z.boolean().parse(a.dirty) })
        return
      }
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
          new Blob([z.string().parse(a.text)]),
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
          const b = await readFile(f.id, f.rev)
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
        os.notify(r.manifest.name + ' · ' + text.parse(a.text))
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
      port.postMessage({ event: 'theme', value: live.current.state.settings.theme })
      port.postMessage({ event: 'visibility', value: visible })
      if (focused) port.postMessage({ event: 'activate', value: true })
      clearTimeout(timeout)
      os.patch(p.pid, { ready: true })
      port.onmessage = async (e) => {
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
          if (alive) port?.postMessage({ id, result })
        } catch (e) {
          port?.postMessage({ id, error: e instanceof z.ZodError ? 'INVALID' : (e as Error).message })
        } finally {
          inflight--
        }
      }
      offerFile.current = (id) => {
        const file = live.current.state.items.find((i) => i.id === id)
        if (file && r.manifest.permissions.includes('files.open'))
          void ask('„' + file.name + '“ zum Lesen freigeben?')
            .then(() => port?.postMessage({ event: 'file', value: offer(file) }))
            .catch(() => {})
      }
      if (p.file) offerFile.current(p.file)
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
      handles.clear()
      window.removeEventListener('message', attach)
    }
  }, [])
  return error ? (
    <div className="empty">{error}</div>
  ) : (
    <iframe
      ref={frame}
      sandbox="allow-scripts"
      title={r.manifest.name}
      allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-write 'none'"
    />
  )
}
export function Browser({ p }: Props) {
  const os = useOS(),
    c = os.state.config,
    frame = useRef<HTMLIFrameElement>(null)
  const origin = p.service ? c.privateBrowser : c.browser
  const live = useRef(os)
  live.current = os
  useEffect(() => {
    if (!c.engine) return
    const iframe = frame.current!
    let alive = true
    async function receive(e: MessageEvent) {
      if (!alive || e.origin !== origin || e.source !== iframe.contentWindow) return
      if (e.data?.type === 'ticket') {
        try {
          const result = await api('ticket', { pid: p.pid, service: p.service })
          if (alive) iframe.contentWindow?.postMessage({ id: e.data.id, result }, origin)
        } catch {
          iframe.contentWindow?.postMessage({ id: e.data.id, error: true }, origin)
        }
      }
      if (
        e.data?.type === 'download' &&
        e.data.blob instanceof Blob &&
        (await os.ask({ title: 'In Downloads speichern?', message: e.data.name, ok: 'Speichern' })) &&
        alive
      )
        await os.act({ type: 'write', name: e.data.name, parent: 'downloads' }, e.data.blob)
      if (e.data?.type === 'bookmark' && !p.service)
        await live.current.set({
          bookmarks: Array.from(new Set([e.data.url, ...live.current.state.settings.bookmarks])).slice(
            0,
            100,
          ),
        })
    }
    window.addEventListener('message', receive)
    iframe.src = origin
    iframe.onload = () =>
      iframe.contentWindow?.postMessage(
        { type: 'start', private: !!p.service, bookmarks: p.service ? [] : os.state.settings.bookmarks },
        origin,
      )
    return () => {
      alive = false
      window.removeEventListener('message', receive)
      void api('disconnect', { pid: p.pid }).catch(() => {})
    }
  }, [])
  return c.engine ? (
    <iframe ref={frame} title="Browser Lite" allow="cross-origin-isolated; fullscreen; autoplay" />
  ) : (
    <div className="empty">Browser Lite benötigt die WebKit-Engine auf dem Server.</div>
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
