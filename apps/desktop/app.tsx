import {
  Component,
  memo,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useContext,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { Icon } from '../../packages/ui/icons.tsx'
import { api, ApiError, readState, root } from '../../packages/sync/index.ts'
import { layout } from '../../packages/core/index.ts'
import { local } from '../../packages/core/local.ts'
import type { Config, State } from '../../packages/contracts/index.ts'
import {
  type Desk,
  type Question,
  Context,
  area,
  editable,
  labels,
  useDesk,
  useMedia,
  wallpapers,
} from './model.tsx'
import { fileUrl, ours, plain, working } from '../system/files.ts'
import { followBack, settle } from './back.ts'
import { createDesk } from './desk.tsx'
import { createDrafts, tidy } from './drafts.ts'
import { follow } from './follow.ts'
import { forgetBrowser, preloadBrowser } from '../../packages/runtime/lite.ts'
import { preloadAll } from './programs.tsx'
import { longPress } from './touch.ts'
import { watchUpdate } from './update.ts'
import { Workspace } from './workspace.tsx'
import { rehearse, Shell } from './shell.tsx'
const inTime = <T,>(job: Promise<T>) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Der Server antwortet nicht.')), 20000)
    job.then(resolve, reject).finally(() => clearTimeout(timer))
  })
export function Boot() {
  const [desk, enter] = useState<Desk>(),
    [config, setConfig] = useState<Config>(),
    [phase, go] = useState<'start' | 'login' | 'failed'>('start'),
    [error, fail] = useState('')
  const [{ start, refresh, leave }] = useState(() => {
    let current: Desk | undefined, running: Promise<void> | undefined, queued: Promise<void> | undefined
    async function load() {
      try {
        const next = await readState()
        setConfig(next.config)
        if (current?.state.id === next.id) {
          if (current.expired) current.put({ expired: false })
          return current.apply(next)
        }
        await current?.end(current.state.guest)
        const drafts = createDrafts(next.id, next.guest)
        enter((current = createDesk(next, refresh, drafts, await drafts.claim())))
        void tidy(next.id)
        // Also after a sign-in that led through another page
        local.remove('signedOut')
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e
        // A session that ran out may continue. One that was ended, here or in another tab, does not.
        const over = current?.state.guest || !!local.get('signedOut')
        if (current && !over && (current.expired || current.processes.some((p) => p.dirty)))
          return current.put({ expired: true })
        await current?.end(over)
        enter((current = undefined))
        void tidy()
        go('login')
        void api<Config>('config').then(forgetBrowser, () => {})
      }
    }
    // One request at a time. Whoever asks while one is running gets the result of the next one.
    function refresh(): Promise<void> {
      if (!running) return (running = load().finally(() => (running = undefined)))
      return (queued ||= running
        .catch(() => {})
        .then(() => {
          queued = undefined
          return refresh()
        }))
    }
    /** Gives up the desktop of a session that ran out. Its unsaved text waits for the same account. */
    async function leave() {
      await current?.end(false)
      enter((current = undefined))
      go('login')
    }
    async function start() {
      go('start')
      fail('')
      const options = api<Config>('config').then((c) => {
        setConfig(c)
        return c
      })
      options.catch(() => {})
      try {
        await inTime(refresh())
        if (current) return
        const { mode } = await inTime(options)
        if (mode === 'dev' && !local.get('signedOut')) {
          go('start')
          await inTime(api('session', { type: 'guest' }))
          await inTime(refresh())
        }
      } catch (e) {
        if (current) return
        fail(plain(e))
        go('failed')
      }
    }
    return { start, refresh, leave }
  })
  useEffect(() => void start(), [])
  if (desk)
    return (
      <Context.Provider value={desk} key={desk.state.id}>
        <Desktop leave={leave} />
      </Context.Provider>
    )
  if (phase !== 'login' || !config)
    return phase === 'failed' ? <Failed message={error} retry={start} /> : <Splash />
  return <Login config={config} refresh={refresh} />
}
function Splash() {
  return (
    <main className="login" role="status" aria-label="BrowserOS startet">
      <div className="splash">
        <Icon id="start" size={64} />
        <p>Verbindung wird aufgebaut …</p>
      </div>
    </main>
  )
}
function Failed({ message, retry }: { message: string; retry: () => void }) {
  return (
    <main className="login">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          retry()
        }}
      >
        <Icon id="start" size={54} />
        <h1>BrowserOS startet nicht</h1>
        <p role="alert">{message}</p>
        <button className="primary" autoFocus>
          Erneut versuchen
        </button>
      </form>
    </main>
  )
}
/** Last resort for an error in the shell itself. Apps have their own boundary per window. */
export class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <Failed
        message="Der Desktop wurde wegen eines Fehlers angehalten. Der Neustart öffnet keine früheren Fenster."
        retry={() => {
          location.hash = 'safe'
          location.reload()
        }}
      />
    ) : (
      this.props.children
    )
  }
}
function Login({ config, refresh }: { config: Config; refresh: () => Promise<void> }) {
  const [register, registering] = useState(false),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  // What the back button did on the desktop is over
  useEffect(() => void settle(), [])
  async function signIn(data: object) {
    wait(true)
    fail('')
    try {
      await api('session', data)
      local.remove('signedOut')
      await refresh()
    } catch (e) {
      fail(plain(e))
    } finally {
      wait(false)
    }
  }
  return (
    <main className="login">
      <form
        aria-busy={busy}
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
        {config.oidc ? (
          <button className="primary" type="button" onClick={() => location.assign(root + 'login')}>
            Anmelden
          </button>
        ) : (
          <>
            <input
              required
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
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
            <button className="primary" disabled={busy}>
              {register ? 'Konto erstellen' : 'Anmelden'}
            </button>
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
              <button type="button" disabled={busy} onClick={() => signIn({ type: 'guest' })}>
                Als Gast fortfahren
              </button>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </form>
    </main>
  )
}
/** Covers a desktop whose session has ended until the same account is back. Its windows stay as they are. */
function Expired({ leave }: { leave: () => void }) {
  const os = useDesk(),
    { name, config } = os.state,
    ref = useRef<HTMLDialogElement>(null)
  const [error, fail] = useState(''),
    [busy, wait] = useState(false)
  useBorrowedFocus(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close?.()
  })
  useEffect(() => {
    // Signed in again in another tab
    const look = () => {
      if (!document.hidden) void os.refresh().catch(() => {})
    }
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [])
  async function submit(password: unknown) {
    if (config.oidc) return void window.open(root + 'login', '_blank')
    wait(true)
    fail('')
    try {
      await api('session', { type: 'login', name, password })
      await os.refresh()
    } catch (e) {
      fail(plain(e))
      wait(false)
    }
  }
  const open = os.processes.filter((p) => p.dirty).map((p) => p.title || labels[p.app] || p.app)
  return (
    <dialog
      ref={ref}
      className="expired"
      aria-labelledby="expired"
      onCancel={(e) => e.preventDefault()}
      // Some browsers close on the second press of Escape all the same
      onClose={(e) => os.expired && e.currentTarget.showModal()}
    >
      <form
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault()
          void submit(new FormData(e.currentTarget).get('password'))
        }}
      >
        <h3 id="expired">Sitzung abgelaufen</h3>
        <p>
          Melde dich wieder als {name} an. Deine Fenster und der ungespeicherte Text bleiben so lange hier:{' '}
          {open.join(', ')}
        </p>
        {config.oidc ? (
          <p>Die Anmeldung öffnet sich in einem neuen Tab. Kehre danach in diesen Tab zurück.</p>
        ) : (
          <>
            <input hidden readOnly name="name" autoComplete="username" value={name} />
            <input
              autoFocus
              required
              type="password"
              name="password"
              placeholder="Passwort"
              aria-label="Passwort"
              autoComplete="current-password"
            />
          </>
        )}
        {error && (
          <p role="alert" className="wrong">
            {error}
          </p>
        )}
        <footer>
          <button className="primary" disabled={busy}>
            Anmelden
          </button>
          <button type="button" onClick={leave}>
            Anderes Konto
          </button>
        </footer>
      </form>
    </dialog>
  )
}
/** Puts the focus back where it was before `take` moved it. */
function useBorrowedFocus(take: () => void | (() => void), from?: Element | null) {
  useLayoutEffect(() => {
    const back = (from || document.activeElement) as HTMLElement | null
    const release = take()
    return () => {
      release?.()
      if (back?.isConnected && back !== document.body) back.focus?.({ preventScroll: true })
    }
  }, [])
}
function Modal({ q }: { q: Question }) {
  const ref = useRef<HTMLDialogElement>(null),
    cancel = useRef<HTMLButtonElement>(null)
  useBorrowedFocus(() => {
    const el = ref.current!
    el.showModal()
    if (q.danger && !q.choices && q.input === undefined) cancel.current?.focus()
    // As long as it is open, nothing outside of it can take the focus.
    return () => el.close?.()
  })
  return (
    <dialog
      ref={ref}
      aria-labelledby="question"
      onCancel={(e) => {
        e.preventDefault()
        q.done(null)
      }}
      onClose={() => q.done(null)}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          q.done(String(new FormData(e.currentTarget).get('answer') ?? 'ok'))
        }}
      >
        <h3 id="question">{q.title}</h3>
        {q.message && <p>{q.message}</p>}
        {q.input !== undefined && (
          <input
            autoFocus
            aria-labelledby="question"
            autoComplete="off"
            // The name without its ending, which is rarely meant to change
            onFocus={({ target: t }) => {
              const end = t.value.lastIndexOf('.')
              t.setSelectionRange(0, end > 0 ? end : t.value.length)
            }}
            name="answer"
            defaultValue={q.input}
            required
            maxLength={180}
          />
        )}
        {q.choices && (
          <select name="answer" required aria-labelledby="question">
            {q.choices.map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        )}
        <footer>
          <button className={q.danger ? 'danger' : 'primary'}>{q.ok || 'OK'}</button>
          <button type="button" ref={cancel} onClick={() => q.done(null)}>
            Abbrechen
          </button>
        </footer>
      </form>
    </dialog>
  )
}
function Questions() {
  const [q] = useDesk().questions
  return q && <Modal key={q.id} q={q} />
}
function Popup({ m }: { m: NonNullable<Desk['menus']> }) {
  const os = useDesk(),
    ref = useRef<HTMLDivElement>(null)
  const items = () => [...ref.current!.querySelectorAll('button')]
  useBorrowedFocus(() => {
    const el = ref.current!,
      desk = el.offsetParent || document.documentElement
    const place = (at: number, size: number, space: number) =>
      Math.max(4, Math.min((at * 100) / os.zoom, space - size - 4)) + 'px'
    el.style.left = place(m.x, el.offsetWidth, desk.clientWidth)
    el.style.top = place(m.y, el.offsetHeight, desk.clientHeight)
    items()[0]?.focus({ preventScroll: true })
  }, m.from)
  const close = () => os.put({ menus: undefined }),
    icons = m.items.some((entry) => entry?.[2])
  function keys(e: KeyboardEvent) {
    const list = items(),
      at = list.indexOf(document.activeElement as HTMLButtonElement)
    const to =
      e.key === 'ArrowDown'
        ? at + 1
        : e.key === 'ArrowUp'
          ? at - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? -1
              : undefined
    if (to !== undefined) list.at(to % list.length)?.focus()
    else if (e.key === 'Escape' || e.key === 'Tab') close()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <div className="menu glass" role="menu" ref={ref} onKeyDown={keys}>
      {m.items.map(
        (entry, i) =>
          entry && (
            <button
              key={i}
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                close()
                entry[1]()
              }}
            >
              {icons && <i>{entry[2]}</i>}
              {entry[0]}
            </button>
          ),
      )}
    </div>
  )
}
function Menus() {
  const { menus } = useDesk()
  return menus && <Popup key={menus.id} m={menus} />
}
function Toast() {
  const os = useDesk()
  return (
    <div role="status">
      {os.work ? (
        <div className="toast glass">
          <span>{os.work}</span>
          {os.stop && <button onClick={os.stop}>Abbrechen</button>}
        </div>
      ) : os.toast && (os.alarm || !os.state.settings.mute) ? (
        <button className="toast glass" onClick={() => os.put({ toast: '' })}>
          {os.toast}
        </button>
      ) : (
        os.update &&
        !os.state.settings.mute && (
          <div className="toast glass">
            <span>BrowserOS wurde aktualisiert.</span>
            <button onClick={() => location.reload()}>Neu laden</button>
            <button onClick={() => os.put({ update: false })}>Später</button>
          </div>
        )
      )}
    </div>
  )
}
/** Remembers the open windows on this device. */
function remember(os: Desk) {
  const save = () => {
    const screen = area(),
      windows = layout(os.processes, screen, true)
    local.set('layout:' + os.state.id, JSON.stringify({ screen, windows }))
  }
  let timer = 0,
    last = os.processes
  const stop = os.watch(() => {
    if (last === os.processes) return
    last = os.processes
    clearTimeout(timer)
    timer = window.setTimeout(save, 300)
  })
  const warn = (e: BeforeUnloadEvent) => {
    if (!working() && !os.processes.some((p) => p.dirty)) return
    e.preventDefault()
    e.returnValue = true
  }
  const leave = () => {
    clearTimeout(timer)
    save()
  }
  window.addEventListener('beforeunload', warn)
  window.addEventListener('pagehide', leave)
  return () => {
    clearTimeout(timer)
    stop()
    window.removeEventListener('beforeunload', warn)
    window.removeEventListener('pagehide', leave)
  }
}
/** Shrinks the desktop to the part above the on-screen keyboard and shows the focused field there. */
function aboveKeyboard(main: HTMLElement) {
  const view = window.visualViewport
  if (!view) return () => {}
  const update = () => {
    const gone = document.documentElement.clientHeight - view.height
    const open = Math.abs(view.scale - 1) < 0.02 && gone > 120 && editable(document.activeElement)
    main.toggleAttribute('data-keyboard', open)
    main.style.setProperty('--visible', open ? view.height + 'px' : '')
    main.style.setProperty('--shift', open ? view.offsetTop + 'px' : '')
    if (open) document.activeElement!.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    // iOS leaves the page moved after the keyboard has closed, which puts the taskbar under its own bar
    else if (Math.abs(view.scale - 1) < 0.02 && (window.scrollX || window.scrollY)) window.scrollTo(0, 0)
  }
  view.addEventListener('resize', update)
  view.addEventListener('scroll', update)
  main.addEventListener('focusin', update)
  return () => {
    view.removeEventListener('resize', update)
    view.removeEventListener('scroll', update)
    main.removeEventListener('focusin', update)
  }
}
const Desktop = memo(function Desktop({ leave }: { leave: () => void }) {
  const os = useDesk(),
    desk = useContext(Context),
    s = os.state.settings,
    zoom = s.scale,
    main = useRef<HTMLElement>(null)
  const night = useMedia('(prefers-color-scheme:dark)')
  useLayoutEffect(() => {
    const { style } = document.documentElement
    style.zoom = String(zoom / 100)
    window.dispatchEvent(new Event('resize'))
    return () => {
      style.zoom = ''
    }
  }, [zoom])
  useEffect(() => {
    const failed = (e: PromiseRejectionEvent) => {
      // What others throw is English and nobody here can do anything about it. The browser logs it
      if (!ours(e.reason)) return
      os.notify(plain(e.reason))
      e.preventDefault()
    }
    window.addEventListener('unhandledrejection', failed)
    const stop = [
      remember(os),
      aboveKeyboard(main.current!),
      longPress(main.current!, () => !!os.menus),
      watchUpdate(desk),
      followBack(desk),
      () => window.removeEventListener('unhandledrejection', failed),
    ]
    preloadAll(Object.keys(os.state.installed).length > 0)
    rehearse(desk)
    return () => stop.forEach((f) => f())
  }, [])
  const { expired } = os
  useEffect(() => (expired ? undefined : follow(os)), [expired])
  const lite = !!os.state.installed.browser
  useEffect(() => (lite ? preloadBrowser(os) : undefined), [lite])
  const dark = s.theme === 'dark' || (s.theme === 'auto' && night)
  const own = os.state.items.find((i) => i.id === s.wallpaper),
    wall = wallpapers[s.wallpaper] || (own ? 'url("' + fileUrl(own) + '")' : wallpapers.bloom)
  return (
    <main
      ref={main}
      className={
        'desktop ' + (dark ? 'dark ' : '') + (s.contrast ? 'contrast ' : '') + (s.reduced ? 'reduced' : '')
      }
      style={{ '--accent': s.accent, '--wall': wall, '--factor': zoom / 100 } as CSSProperties}
      onPointerDownCapture={(e) => {
        const t = e.target as HTMLElement
        if (os.menus && !t.closest('.menu')) os.put({ menus: undefined })
        if (!t.closest('.panel,.bar,.menu')) os.show('')
      }}
      onContextMenu={(e) => {
        if (!editable(e.target)) e.preventDefault()
      }}
      // A file dropped next to a target would replace the desktop in this tab.
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDrop={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
    >
      <Workspace />
      <Shell />
      <Toast />
      <Menus />
      <Questions />
      {expired && <Expired leave={leave} />}
    </main>
  )
})
