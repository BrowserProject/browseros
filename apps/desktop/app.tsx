import { useState, useEffect, useRef, useCallback, type CSSProperties } from 'react'
import { Icon } from '../../packages/ui/icons.tsx'
import {
  api,
  ApiError,
  change,
  pending,
  readFile,
  readState,
  retry,
  root,
} from '../../packages/sync/index.ts'
import { focus, layout, resume, spawn, type Process } from '../../packages/core/index.ts'
import { ext, isImage, isMedia, validName } from '../../packages/files/index.ts'
import type { Config, State, Launch } from '../../packages/contracts/index.ts'
import {
  type OS,
  Context,
  type Dialog,
  type Menu,
  apps,
  installed,
  allApps,
  chooseFile,
  download,
  wallpapers,
  label,
} from './model.tsx'
import { Workspace } from './workspace.tsx'
import { Shell } from './shell.tsx'
import { Copy, Scissors, Trash2, FolderOpen, Download, Pencil, Star, RotateCcw } from 'lucide-react'
import { compress } from '../system/archive.tsx'
const size = () => {
  const work = document.querySelector('.work')
  return {
    w: work?.clientWidth || document.documentElement.clientWidth,
    h: work?.clientHeight || document.documentElement.clientHeight - 52,
  }
}
export function Boot() {
  const [state, update] = useState<State>(),
    [config, setConfig] = useState<Config>(),
    [error, fail] = useState(''),
    [register, registering] = useState(false)
  const refresh = useCallback(async () => {
    try {
      const next = await readState()
      update((old) => (old && old.id === next.id && old.rev > next.rev ? old : next))
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        update(undefined)
        return
      }
      throw e
    }
  }, [])
  useEffect(() => {
    void (async () => {
      const c = await api<Config>('config')
      setConfig(c)
      try {
        update(await readState())
      } catch (e) {
        if (
          e instanceof ApiError &&
          e.status === 401 &&
          c.mode === 'dev' &&
          !localStorage.getItem('signedOut')
        ) {
          await api('session', { type: 'guest' })
          await refresh()
        } else if (!(e instanceof ApiError)) throw e
      }
    })().catch((e) => fail(e.message))
  }, [refresh])
  if (state) return <Desktop key={state.id} state={state} refresh={refresh} />
  async function signIn(data: object) {
    try {
      await api('session', data)
      localStorage.removeItem('signedOut')
      await refresh()
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <div className="login">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void signIn({
            type: register ? 'register' : 'login',
            ...Object.fromEntries(new FormData(e.currentTarget)),
          })
        }}
      >
        <Icon id="start" size={54} />
        <h1>BrowserOS</h1>
        {config?.oidc ? (
          <button className="primary" type="button" onClick={() => location.assign(root + 'login')}>
            Anmelden
          </button>
        ) : (
          config && (
            <>
              <input
                required
                autoComplete="username"
                name="name"
                minLength={3}
                placeholder="Benutzername"
                aria-label="Benutzername"
              />
              <input
                required
                type="password"
                name="password"
                minLength={10}
                placeholder="Passwort · ab 10 Zeichen"
                autoComplete={register ? 'new-password' : 'current-password'}
                aria-label="Passwort"
              />
              <button className="primary">{register ? 'Konto erstellen' : 'Anmelden'}</button>
              {config.registration && (
                <button
                  type="button"
                  onClick={() => {
                    registering(!register)
                    fail('')
                  }}
                >
                  {register ? 'Zur Anmeldung' : 'Neues Konto erstellen'}
                </button>
              )}
              {config.mode === 'dev' && (
                <button type="button" onClick={() => signIn({ type: 'guest' })}>
                  Als Gast fortfahren
                </button>
              )}
            </>
          )
        )}
        {error && <p role="alert">{error}</p>}
      </form>
    </div>
  )
}
type Question = Dialog & { done: (s: string | null) => void }
function Modal({ q }: { q: Question }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        q.done(null)
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          q.done(String(new FormData(e.currentTarget).get('answer') ?? 'ok'))
        }}
      >
        <h3>{q.title}</h3>
        {q.message && <p>{q.message}</p>}
        {q.input !== undefined && (
          <input
            autoFocus
            onFocus={(e) => e.target.select()}
            name="answer"
            defaultValue={q.input}
            required
            maxLength={180}
          />
        )}
        {q.choices && (
          <select name="answer" required>
            {q.choices.map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        )}
        <footer>
          <button className={q.danger ? 'danger' : 'primary'}>{q.ok || 'OK'}</button>
          <button type="button" onClick={() => q.done(null)}>
            Abbrechen
          </button>
        </footer>
      </form>
    </dialog>
  )
}
function Desktop({ state, refresh }: { state: State; refresh: () => Promise<void> }) {
  const s = state.settings
  const [desk, switchTo] = useState(0),
    [panel, show] = useState(''),
    [busy, work] = useState(0),
    [online, connect] = useState(navigator.onLine)
  const [logs, log] = useState<string[]>([]),
    [toast, pop] = useState(''),
    [menus, context] = useState<{ x: number; y: number; items: Menu }>()
  const [questions, ask] = useState<Question[]>([]),
    [clip, clipboard] = useState<OS['clip']>()
  const timer = useRef<number>(0)
  const notify = useCallback((msg: string) => {
    log((a) => [msg, ...a].slice(0, 50))
    pop(msg)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => pop(''), 3800)
  }, [])
  const [processes, list] = useState<Process[]>(() => {
    if (!s.restore || location.hash === '#safe') return []
    try {
      return resume(JSON.parse(localStorage.getItem('layout:' + state.id) || '[]'), size()).filter(
        (p) => allApps(state).includes(p.app) && !p.app.includes('.') && !p.service,
      )
    } catch {
      return []
    }
  })
  const [zoom, setZoom] = useState(Number(localStorage.getItem('zoom:' + state.id) || 100))
  useEffect(() => {
    const rootEl = document.documentElement
    rootEl.style.zoom = String(zoom / 100)
    window.dispatchEvent(new Event('resize'))
    return () => {
      rootEl.style.zoom = ''
    }
  }, [zoom])
  useEffect(() => {
    const handler = (e: PromiseRejectionEvent) => {
      notify(e.reason?.message || 'Aktion fehlgeschlagen')
      e.preventDefault()
    }
    const sync = async () => {
      try {
        const conflicts = await retry(state.id)
        if (conflicts) notify('Konfliktkopien in Dokumente abgelegt')
        await refresh()
        connect(true)
      } catch (e) {
        connect(false)
        if (e instanceof ApiError) notify(e.message)
      }
    }
    const events = new EventSource(root + 'events')
    events.onopen = sync
    events.onmessage = () => refresh().catch(() => connect(false))
    events.onerror = () => {
      connect(false)
      void refresh().catch(() => {})
    }
    window.addEventListener('online', sync)
    window.addEventListener('unhandledrejection', handler)
    return () => {
      clearTimeout(timer.current)
      events.close()
      window.removeEventListener('online', sync)
      window.removeEventListener('unhandledrejection', handler)
    }
  }, [state.id, refresh, notify])
  useEffect(() => {
    const save = () =>
      localStorage.setItem(
        'layout:' + state.id,
        JSON.stringify(
          layout(
            processes.filter((p) => p.workspace === desk),
            size(),
          ),
        ),
      )
    const timeout = setTimeout(save, 300)
    const warn = (e: BeforeUnloadEvent) => {
      save()
      if (processes.some((p) => p.dirty)) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      clearTimeout(timeout)
      window.removeEventListener('beforeunload', warn)
    }
  }, [processes, state.id, desk])
  useEffect(() => {
    list((old) =>
      old.filter((p) => allApps(state).includes(p.app) && (!p.service || !!state.installed.private)),
    )
  }, [state.installed, state.catalog])
  const os: OS = {
    state,
    refresh,
    processes,
    workspace: desk,
    switchTo,
    busy,
    online,
    notify,
    ask: (d) =>
      new Promise((resolve) =>
        ask((a) => [
          ...a,
          {
            ...d,
            done: (answer) => {
              ask((a) => a.slice(1))
              resolve(answer)
            },
          },
        ]),
      ),
    menu: (e, items) => {
      e.preventDefault()
      e.stopPropagation()
      show('')
      context({ x: e.clientX, y: e.clientY, items })
    },
    patch: (pid, data) => list((l) => l.map((p) => (p.pid === pid ? { ...p, ...data } : p))),
    focus: (pid) => {
      show('')
      list((l) => focus(l, pid))
    },
    close: async (pid, force = false) => {
      if (
        !force &&
        processes.find((p) => p.pid === pid)?.dirty &&
        !(await os.ask({
          title: 'Ungespeicherte Änderungen',
          message: 'Änderungen verwerfen und Fenster schließen?',
          ok: 'Verwerfen',
          danger: true,
        }))
      )
        return
      list((l) => l.filter((p) => p.pid !== pid))
    },
    launch(input) {
      const launch: Launch =
        typeof input === 'string'
          ? input === 'trash' || input === 'pc'
            ? { app: 'explorer', folder: input === 'trash' ? 'trash' : 'home' }
            : { app: input }
          : input
      const app = launch.app
      const manifest = installed(state).find((r) => r.manifest.id === app)?.manifest
      if (!allApps(state).includes(app)) {
        notify('App nicht installiert')
        return
      }
      show('')
      list((l) => {
        const current = l.find(
          (p) =>
            p.workspace === desk &&
            p.app === app &&
            ((manifest && manifest.instances !== 'multiple') ||
              (launch.file
                ? p.file === launch.file
                : ['settings', 'store', 'tasks', 'private', 'space'].includes(app))),
        )
        if (current) {
          const next = focus(l, current.pid)
          if (manifest && launch.file) next[next.length - 1] = { ...next.at(-1)!, file: launch.file }
          if (launch.folder && ['settings', 'store'].includes(app))
            next[next.length - 1] = { ...next.at(-1)!, folder: launch.folder }
          return next
        }
        const [, w, h] = apps[app] || [app, manifest?.window?.width || 720, manifest?.window?.height || 500]
        return [...l, 'pid' in launch ? (launch as Process) : spawn(launch, size(), l.length, w, h, desk)]
      })
    },
    open(i, app) {
      if (i.folder) {
        os.launch({ app: 'explorer', folder: i.id })
        return
      }
      if (!app && ext(i.name) === '.bosapp') {
        void (async () => {
          const bytes = await (await readFile(i.id)).arrayBuffer()
          const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
            b.toString(16).padStart(2, '0'),
          ).join('')
          const approved = state.catalog.find((r) => r.hash === digest && r.status === 'approved')
          if (!approved) return notify('Dieses Paket hat keine Freigabe im App Store.')
          os.launch({ app: 'store', folder: approved.manifest.id })
        })()
        return
      }
      const chosen = app || s.defaults[ext(i.name)]
      os.launch({
        app:
          chosen && allApps(state).includes(chosen)
            ? chosen
            : isImage(i.name)
              ? 'viewer'
              : isMedia(i.name)
                ? 'player'
                : ext(i.name) === '.zip'
                  ? 'archive'
                  : 'editor',
        file: i.id,
      })
      void os.set({ recent: [i.id, ...s.recent.filter((k) => k !== i.id)].slice(0, 15) })
    },
    async act(cmd, body) {
      work((n) => n + 1)
      try {
        const result = await change(state.id, cmd, body)
        if (result.conflict) notify('Neuere Version gefunden. Konfliktkopie in Dokumente gespeichert.')
        await refresh()
        return result
      } finally {
        work((n) => n - 1)
      }
    },
    async set(patch) {
      if (patch.scale) {
        setZoom(patch.scale)
        localStorage.setItem('zoom:' + state.id, String(patch.scale))
        return {}
      }
      return os.act({ type: 'settings', patch })
    },
    async logout(lock) {
      if ((await pending(state.id)).length) {
        notify('Erst vorgemerkte Dateien synchronisieren.')
        return
      }
      if (
        (processes.some((p) => p.dirty) || state.guest) &&
        !(await os.ask({
          title: state.guest ? 'Gastsitzung beenden?' : 'Änderungen verwerfen?',
          message: state.guest
            ? 'Beim Verlassen geht der Zugriff auf deine Gastdateien verloren.'
            : 'Ungespeicherte Änderungen gehen verloren.',
          ok: 'Fortfahren',
        }))
      )
        return
      localStorage.setItem('signedOut', '1')
      await api(state.guest ? 'delete' : 'logout', {})
      location.reload()
    },
    clip,
    copy: (ids, cut) => clipboard({ ids, cut }),
    async paste(parent) {
      if (clip) {
        for (const id of clip.ids) await os.act({ type: 'file', op: clip.cut ? 'move' : 'copy', id, parent })
        if (clip.cut) clipboard(undefined)
      }
    },
    async files(op, items, parent) {
      if (
        op === 'purge' &&
        !(await os.ask({
          title: 'Endgültig löschen?',
          message: 'Diese Aktion lässt sich nicht rückgängig machen.',
          ok: 'Löschen',
          danger: true,
        }))
      )
        return
      for (const i of items) {
        const name = op === 'rename' ? await os.ask({ title: 'Umbenennen', input: i.name }) : undefined
        if (name === null) return
        await os.act({ type: 'file', op, id: i.id, parent, name })
      }
    },
    async newItem(parent, folder) {
      const name = await os.ask({
        title: folder ? 'Neuer Ordner' : 'Neues Textdokument',
        input: folder ? 'Neuer Ordner' : 'Dokument.txt',
        ok: 'Erstellen',
      })
      if (!name) return
      if (!validName(name)) return notify('Ungültiger Dateiname')
      await os.act({ type: 'create', name, folder, parent })
    },
    async upload(parent, files) {
      for (const file of files || (await chooseFile('', true)))
        await os.act({ type: 'write', parent, name: file.name }, file)
    },
    fileMenu(items, parent) {
      const i = items[0]
      if (i.trash)
        return [
          ['Wiederherstellen', () => os.files('restore', items), <RotateCcw />],
          ['Endgültig löschen', () => os.files('purge', items), <Trash2 />],
        ]
      const choices = [
        'editor',
        'viewer',
        'player',
        ...installed(state)
          .filter((r) => r.manifest.permissions.includes('files.open'))
          .map((r) => r.manifest.id),
      ]
      return [
        ['Öffnen', () => os.open(i), <FolderOpen />],
        !i.folder
          ? [
              'Öffnen mit …',
              async () => {
                const app = await os.ask({
                  title: 'Öffnen mit',
                  choices: choices.map((k) => [k, label(state, k)]),
                })
                if (app) os.open(i, app)
              },
            ]
          : null,
        [
          'Ausschneiden',
          () =>
            os.copy(
              items.map((i) => i.id),
              true,
            ),
          <Scissors />,
        ],
        [
          'Kopieren',
          () =>
            os.copy(
              items.map((i) => i.id),
              false,
            ),
          <Copy />,
        ],
        ['Umbenennen', () => os.files('rename', [i]), <Pencil />],
        [
          i.favorite ? 'Favorit entfernen' : 'Zu Favoriten hinzufügen',
          () => os.files('favorite', [i]),
          <Star />,
        ],
        !i.folder ? ['Herunterladen', () => download(root + 'file/' + i.id, i.name), <Download />] : null,
        items.every((i) => !i.folder) ? ['Als ZIP komprimieren', () => compress(os, items, i.parent)] : null,
        isImage(i.name) ? ['Als Hintergrund festlegen', () => os.set({ wallpaper: i.id })] : null,
        i.history.length
          ? [
              'Frühere Versionen',
              async () => {
                const v = await os.ask({
                  title: 'Version wiederherstellen',
                  choices: i.history.map((v) => [
                    String(v.rev),
                    new Date(v.time).toLocaleString() + ' · v' + v.rev,
                  ]),
                })
                if (v) await os.act({ type: 'file', op: 'version', id: i.id, version: Number(v) })
              },
            ]
          : null,
        ['Löschen', () => os.files('delete', items), <Trash2 />],
      ]
    },
  }
  const dark = s.theme === 'dark' || (s.theme === 'auto' && matchMedia('(prefers-color-scheme:dark)').matches)
  const wall = wallpapers[s.wallpaper] || 'url("' + root + 'file/' + encodeURIComponent(s.wallpaper) + '")'
  const clear = () => {
    context(undefined)
    show('')
  }
  return (
    <Context.Provider value={{ ...os, state: { ...state, settings: { ...s, scale: zoom } } }}>
      <main
        className={
          'desktop ' + (dark ? 'dark ' : '') + (s.contrast ? 'contrast ' : '') + (s.reduced ? 'reduced' : '')
        }
        style={{ '--accent': s.accent, '--wall': wall, '--factor': zoom / 100 } as CSSProperties}
        onPointerDownCapture={(e) => {
          const t = e.target as HTMLElement
          if (!t.closest('.menu')) context(undefined)
          if (!t.closest('.panel,.bar')) show('')
        }}
        onContextMenu={(e) => {
          if (!(e.target as HTMLElement).closest('input,textarea')) e.preventDefault()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') clear()
        }}
      >
        <Workspace replace={list} />
        <Shell panel={panel} show={show} logs={logs} clearLogs={() => log([])} replace={list} />
        {toast && !s.mute && (
          <button className="toast glass" onClick={() => pop('')}>
            {toast}
          </button>
        )}
        {menus && (
          <div
            className="menu glass"
            style={{
              left: Math.max(4, Math.min(menus.x / (zoom / 100), innerWidth / (zoom / 100) - 264)),
              top: Math.max(
                4,
                Math.min(
                  menus.y / (zoom / 100),
                  innerHeight / (zoom / 100) - menus.items.filter(Boolean).length * 36 - 20,
                ),
              ),
            }}
          >
            {menus.items.map(
              (entry, i) =>
                entry && (
                  <button
                    key={i}
                    onClick={() => {
                      context(undefined)
                      entry[1]()
                    }}
                  >
                    {entry[2]}
                    {entry[0]}
                  </button>
                ),
            )}
          </div>
        )}
        {questions[0] && <Modal key={questions[0].title} q={questions[0]} />}
      </main>
    </Context.Provider>
  )
}
