import { memo, useState, useEffect, useRef, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Bell,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Wifi,
  WifiOff,
  Volume2,
  VolumeX,
  Search,
  PanelsTopLeft,
  Power,
  Lock,
  Settings,
  Monitor,
  Sun,
  Moon,
  Check,
  CloudOff,
  Maximize,
  Minimize,
  PanelTop,
  UserRound,
  Plus,
  RotateCw,
} from 'lucide-react'
import {
  Context,
  AppIcon,
  FileIcon,
  allApps,
  compact,
  editable,
  label,
  matches,
  useDesk,
  useMedia,
  type Desk,
  type Menu,
} from './model.tsx'
import { preload } from './programs.tsx'
/** Current time, renewed at every full minute. */
function useNow() {
  const [now, tick] = useState(() => new Date())
  useEffect(() => {
    let timer = 0
    const next = () => {
      clearTimeout(timer)
      tick(new Date())
      timer = window.setTimeout(next, 60010 - (Date.now() % 60000))
    }
    next()
    // Timers of a sleeping device or a hidden tab come late.
    document.addEventListener('visibilitychange', next)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', next)
    }
  }, [])
  return now
}
function Calendar() {
  const now = useNow()
  const [offset, change] = useState(0),
    first = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  return (
    <div className="calendar">
      <div className="row">
        <strong>{first.toLocaleDateString('de', { month: 'long', year: 'numeric' })}</strong>
        <span className="grow" />
        <button aria-label="Vorheriger Monat" onClick={() => change(offset - 1)}>
          <ChevronLeft />
        </button>
        <button aria-label="Nächster Monat" onClick={() => change(offset + 1)}>
          <ChevronRight />
        </button>
      </div>
      <div className="days">
        {['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((x) => (
          <small key={x}>{x}</small>
        ))}
        {Array.from({ length: 42 }, (_, i) => {
          const day = new Date(first)
          day.setDate(i - ((first.getDay() + 6) % 7) + 1)
          return (
            <span
              key={i}
              aria-current={day.toDateString() === now.toDateString() ? 'date' : undefined}
              className={
                day.toDateString() === now.toDateString()
                  ? 'today'
                  : day.getMonth() !== first.getMonth()
                    ? 'dim'
                    : ''
              }
            >
              {day.getDate()}
            </span>
          )
        })}
      </div>
    </div>
  )
}
const toggle = (os: Desk, key: string) => os.show(os.panel === key ? '' : key)
const statusOf = (os: Desk) => (os.busy ? 'Synchronisiert …' : os.online ? 'Synchronisiert' : 'Offline')
const pinnedApps = (os: Desk) => {
  const all = allApps(os.state)
  return os.state.settings.pins.filter((k) => all.includes(k))
}
const windowsOf = (os: Desk) => os.processes.filter((p) => p.workspace === os.workspace)
function showDesktop(os: Desk) {
  const hide = windowsOf(os).some((p) => !p.min)
  os.list((l) => l.map((p) => (p.workspace === os.workspace ? { ...p, min: hide } : p)))
  os.show('')
}
function appMenu(os: Desk, id: string): Menu {
  const pinned = pinnedApps(os),
    { shortcuts } = os.state.settings,
    runs = windowsOf(os).filter((p) => p.app === id)
  return [
    ['Öffnen', () => os.launch(id)],
    [
      pinned.includes(id) ? 'Von Taskleiste lösen' : 'An Taskleiste anheften',
      () => os.set({ pins: pinned.includes(id) ? pinned.filter((k) => k !== id) : [...pinned, id] }),
    ],
    !shortcuts.includes(id) ? ['Auf Desktop ablegen', () => os.set({ shortcuts: [...shortcuts, id] })] : null,
    ...runs.map((p) => [p.title || label(os.state, id), () => os.focus(p.pid)] as [string, () => void]),
    runs.length
      ? [
          'Alle Fenster schließen',
          async () => {
            for (const p of runs) await os.close(p.pid)
          },
        ]
      : null,
  ]
}
function Clock() {
  const os = useDesk(),
    s = os.state.settings,
    now = useNow()
  const options = { timeZone: s.timezone || undefined }
  const time = now.toLocaleTimeString(s.locale, { ...options, hour: '2-digit', minute: '2-digit' })
  const date = now.toLocaleDateString(s.locale, {
    ...options,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
  const { length } = os.logs
  return (
    <button
      className="time"
      aria-label={'Uhrzeit ' + time + ', ' + date + ', ' + length + ' Benachrichtigungen'}
      aria-expanded={os.panel === 'calendar'}
      onClick={() => toggle(os, 'calendar')}
    >
      <span>
        {time}
        <br />
        {date}
      </span>
      <Bell size={16} fill={length ? 'currentColor' : 'none'} />
    </button>
  )
}
const Bar = memo(function Bar() {
  const os = useDesk(),
    { state, panel } = os,
    s = state.settings
  const dock = useRef<HTMLDivElement>(null)
  const current = windowsOf(os),
    focused = current.findLast((p) => !p.min)?.app
  const visible = allApps(state),
    pinned = pinnedApps(os)
  const group = Array.from(new Set([...pinned, ...current.map((p) => p.app)]))
  const status = statusOf(os)
  useEffect(() => {
    // The dock scrolls when it is full: with whole buttons only and the app in use in sight, also after a turn.
    const show = () => {
      const el = dock.current
      // A new desktop measures while the one of another account is just going
      if (!el) return
      const [a, b] = el.children as unknown as HTMLElement[],
        step = b ? b.offsetLeft - a.offsetLeft : 0
      el.style.maxWidth = ''
      if (step && el.scrollWidth > el.clientWidth)
        el.style.maxWidth =
          Math.max(1, Math.floor((el.clientWidth + step - a.offsetWidth) / step)) * step -
          step +
          a.offsetWidth +
          'px'
      el.querySelector('.running.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }
    show()
    window.addEventListener('resize', show)
    return () => window.removeEventListener('resize', show)
  }, [focused, group.length])
  return (
    <div
      className={'bar glass ' + (s.left ? 'left' : '')}
      role="group"
      aria-label="Taskleiste"
      onContextMenu={(e) =>
        os.menu(e, [
          ['Task-Manager', () => os.launch('tasks')],
          ['Taskleisteneinstellungen', () => os.launch('settings')],
        ])
      }
    >
      <div className="corner">
        {!s.left && (
          <button
            className="sync"
            onClick={() => toggle(os, 'sync')}
            title={status}
            aria-expanded={panel === 'sync'}
          >
            {os.online ? <AppIcon id="cloud" size={34} /> : <CloudOff />}
            <span>
              BrowserOS<small>{status}</small>
            </span>
          </button>
        )}
      </div>
      <div className="dock">
        <button
          title="Start"
          aria-label="Start"
          aria-expanded={panel === 'start'}
          className={panel === 'start' ? 'on' : ''}
          onClick={() => toggle(os, 'start')}
          onContextMenu={(e) =>
            os.menu(e, [
              ['Explorer', () => os.launch('explorer')],
              ['Einstellungen', () => os.launch('settings')],
              ['Terminal', () => os.launch('terminal')],
              ['Task-Manager', () => os.launch('tasks')],
              ['Abmelden', () => os.logout()],
            ])
          }
        >
          <AppIcon id="start" size={27} />
        </button>
        <button
          className="searchbox"
          onClick={() => toggle(os, 'search')}
          aria-label="Suchen"
          aria-expanded={panel === 'search'}
        >
          <Search size={18} />
          <span>Suchen</span>
        </button>
        <button
          aria-label="Aktive Anwendungen"
          title="Aktive Anwendungen"
          aria-expanded={panel === 'overview'}
          onClick={() => toggle(os, 'overview')}
        >
          <PanelsTopLeft size={23} />
        </button>
        <div className="apps" ref={dock}>
          {group.map((id) => {
            const runs = current.filter((p) => p.app === id),
              active = focused === id
            return (
              <button
                key={id}
                title={label(state, id)}
                aria-label={label(state, id)}
                className={(runs.length ? 'running ' : '') + (active ? 'on' : '')}
                aria-expanded={runs.length > 1 ? panel === id : undefined}
                draggable
                onPointerEnter={() => preload(id)}
                onDragStart={(e) => e.dataTransfer.setData('pin', id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const key = e.dataTransfer.getData('pin')
                  if (!visible.includes(key)) return
                  const pins = pinned.filter((k) => k !== key)
                  pins.splice(pinned.indexOf(id), 0, key)
                  void os.set({ pins })
                }}
                onClick={(e) => {
                  if (!runs.length || e.shiftKey) os.launch(id)
                  else if (runs.length > 1) toggle(os, id)
                  else if (active) os.patch(runs[0].pid, { min: true })
                  else os.focus(runs[0].pid)
                }}
                onContextMenu={(e) => os.menu(e, appMenu(os, id))}
              >
                <AppIcon id={id} size={28} />
              </button>
            )
          })}
        </div>
      </div>
      <div className="tray">
        <button
          className="more"
          aria-label="Weitere Symbole"
          aria-expanded={panel === 'sync'}
          onClick={() => toggle(os, 'sync')}
        >
          <ChevronUp size={16} />
        </button>
        <button
          className="lang"
          title="Zeit und Sprache"
          onClick={() => os.launch({ app: 'settings', folder: 'Zeit & Sprache' })}
        >
          {s.locale.startsWith('de') ? 'DEU' : s.locale === 'fr-FR' ? 'FRA' : 'ENG'}
        </button>
        <button
          className="quickBtn"
          title="Schnelleinstellungen"
          aria-label="Schnelleinstellungen"
          aria-expanded={panel === 'quick'}
          onClick={() => toggle(os, 'quick')}
        >
          {os.online ? <Wifi /> : <WifiOff />}
          {s.mute ? <VolumeX /> : <Volume2 />}
        </button>
        <Clock />
        <button
          className="showdesk"
          title="Desktop anzeigen"
          aria-label="Desktop anzeigen"
          onClick={() => showDesktop(os)}
        />
      </div>
    </div>
  )
})
function Start() {
  const os = useDesk(),
    { state } = os,
    s = state.settings
  const [query, search] = useState('')
  const visible = allApps(state),
    pinned = pinnedApps(os)
  const q = query.trim().toLowerCase()
  const matching = [...pinned, ...visible.filter((k) => !pinned.includes(k))].filter((id) =>
    label(state, id).toLowerCase().includes(q),
  )
  const files = q
    ? state.items.filter((i) => !i.trash && i.name.toLowerCase().includes(q)).slice(0, 8)
    : s.recent
        .map((id) => state.items.find((i) => i.id === id && !i.trash))
        .filter((i) => !!i)
        .slice(0, 6)
  return (
    <Panel name="Start" className={'start ' + (s.left ? 'fromleft' : '')}>
      <label className="search">
        <Search />
        <input
          // On touch screens Start would open together with the on-screen keyboard.
          autoFocus={os.panel === 'search' || !matches('(pointer: coarse)')}
          enterKeyHint="go"
          placeholder="Apps und Dateien suchen"
          aria-label="Apps und Dateien suchen"
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              // The rest of the key press would go to the field that the app focuses
              e.preventDefault()
              if (matching[0]) os.launch(matching[0])
              else if (files[0]) os.open(files[0])
            }
          }}
        />
      </label>
      <div className="startApps scroll">
        {(!q || !!matching.length) && <h3>{q ? 'Suchergebnisse' : 'Alle Apps'}</h3>}
        <div className="appgrid">
          {matching.map((id) => (
            <button
              key={id}
              onPointerEnter={() => preload(id)}
              onClick={() => os.launch(id)}
              onContextMenu={(e) => os.menu(e, appMenu(os, id))}
            >
              <AppIcon id={id} size={38} />
              {label(state, id)}
            </button>
          ))}
        </div>
        <h3>{q ? 'Dateien' : 'Zuletzt verwendet'}</h3>
        <div className="recent">
          {files.map((i) => (
            <button key={i.id} onClick={() => os.open(i)}>
              <FileIcon item={i} size={29} />
              <span>{i.name}</span>
            </button>
          ))}
        </div>
        {!files.length && (
          <p className="dim">{q ? 'Keine passenden Dateien' : 'Geöffnete Dateien erscheinen hier.'}</p>
        )}
      </div>
      <footer>
        <button onClick={() => os.launch({ app: 'settings', folder: 'Konto' })}>
          <UserRound />
          {state.name}
        </button>
        <span className="grow" />
        {!state.guest && (
          <button onClick={() => os.logout()} title="Sperren" aria-label="Sperren">
            <Lock />
          </button>
        )}
        <button
          title="Ein- oder abmelden"
          aria-label="Ein- oder abmelden"
          onClick={(e) =>
            os.menu(e, [
              [state.guest ? 'Anmelden oder Konto erstellen' : 'Abmelden', () => os.logout()],
              ['Neu laden', () => location.reload()],
              [
                'Abgesicherter Start',
                () => {
                  location.hash = 'safe'
                  location.reload()
                },
              ],
            ])
          }
        >
          <Power />
        </button>
      </footer>
    </Panel>
  )
}
function Fullscreen() {
  const [on, set] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const listener = () => set(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', listener)
    return () => document.removeEventListener('fullscreenchange', listener)
  }, [])
  // iPhones have no full screen for web pages.
  if (!document.documentElement.requestFullscreen) return null
  return (
    <button
      aria-pressed={on}
      onClick={() => (on ? document.exitFullscreen() : document.documentElement.requestFullscreen())}
    >
      {on ? <Minimize /> : <Maximize />}Vollbild
    </button>
  )
}
function Volume() {
  const os = useDesk(),
    { mute, volume } = os.state.settings
  const [value, change] = useState(volume),
    timer = useRef(0)
  useEffect(() => change(volume), [volume])
  return (
    <div className="row sound">
      <button
        aria-label={mute ? 'Ton einschalten' : 'Ton ausschalten'}
        onClick={() => os.set({ mute: !mute })}
      >
        {mute ? <VolumeX /> : <Volume2 />}
      </button>
      <input
        aria-label="Medienlautstärke"
        type="range"
        value={mute ? 0 : value}
        onChange={(e) => {
          const volume = +e.target.value
          change(volume)
          clearTimeout(timer.current)
          timer.current = window.setTimeout(() => os.set({ volume, mute: false }), 250)
        }}
      />
      <button aria-label="Einstellungen" onClick={() => os.launch('settings')}>
        <Settings />
      </button>
    </div>
  )
}
function Quick() {
  const os = useDesk(),
    { theme } = os.state.settings
  return (
    <>
      <div className="tiles">
        <button className={os.online ? 'on' : ''} onClick={() => toggle(os, 'sync')}>
          {os.online ? <Wifi /> : <WifiOff />}
          {os.online ? 'Verbunden' : 'Offline'}
        </button>
        <button
          className={theme === 'dark' ? 'on' : ''}
          aria-pressed={theme === 'dark'}
          aria-label="Dunkles Design"
          onClick={() => os.set({ theme: theme === 'dark' ? 'light' : 'dark' })}
        >
          {theme === 'dark' ? <Moon /> : <Sun />}Design
        </button>
        <Fullscreen />
      </div>
      <Volume />
    </>
  )
}
function Sync() {
  const os = useDesk()
  return (
    <>
      <h3>BrowserOS</h3>
      <p>
        {statusOf(os)} · {os.state.name}
      </p>
      <button className="row" onClick={() => os.refresh()}>
        <RotateCw />
        Jetzt aktualisieren
      </button>
      <button className="row" onClick={() => os.launch({ app: 'settings', folder: 'Konto' })}>
        <UserRound />
        Konto und Geräte
      </button>
      <button className="row" onClick={() => os.launch('store')}>
        <AppIcon id="store" size={18} />
        App Store
      </button>
    </>
  )
}
function Notifications() {
  const os = useDesk(),
    phone = useMedia(compact)
  return (
    <>
      {phone && (
        // The tray has no room for these on phones.
        <>
          <Quick />
          <button className="row" onClick={() => showDesktop(os)}>
            <Monitor />
            Desktop anzeigen
          </button>
          <button className="row" onClick={() => os.launch({ app: 'settings', folder: 'Zeit & Sprache' })}>
            <Settings />
            Zeit und Sprache
          </button>
          <hr />
        </>
      )}
      <div className="row">
        <h3>Benachrichtigungen</h3>
        <span className="grow" />
        {!!os.logs.length && (
          <button aria-label="Benachrichtigungen löschen" onClick={() => os.put({ logs: [] })}>
            <Check />
          </button>
        )}
      </div>
      {!os.logs.length && <p className="dim">Keine neuen Benachrichtigungen</p>}
      {os.logs.map((l, i) => (
        <p key={i}>{l}</p>
      ))}
      <hr />
      <Calendar />
    </>
  )
}
function Overview({ app }: { app?: string }) {
  const os = useDesk(),
    current = windowsOf(os)
  const [count, spaces] = useState(() =>
    Math.max(2, ...os.processes.map((p) => p.workspace + 1), os.workspace + 1),
  )
  return (
    <>
      <div className="row">
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            className={os.workspace === i ? 'primary' : ''}
            aria-pressed={os.workspace === i}
            onClick={() => os.switchTo(i)}
          >
            <Monitor /> Desktop {i + 1}
          </button>
        ))}
        {count < 6 && (
          <button
            onClick={() => {
              spaces(count + 1)
              os.switchTo(count)
            }}
          >
            <Plus />
            Neu
          </button>
        )}
      </div>
      {current
        .filter((p) => !app || p.app === app)
        .map((p) => (
          <button className="line" key={p.pid} onClick={() => os.focus(p.pid)}>
            <AppIcon id={p.app} />
            <span>{p.title || label(os.state, p.app)}</span>
          </button>
        ))}
      {!current.length && <p className="dim">Keine offenen Fenster</p>}
      <button className="row" onClick={() => os.launch('space')}>
        <PanelTop />
        Arbeitsbereiche
      </button>
    </>
  )
}
/** Takes the focus when nothing inside does. */
function Panel({ name, className, children }: { name: string; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current!
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true })
  }, [])
  return (
    <div className={'panel glass ' + className} role="region" aria-label={name} tabIndex={-1} ref={ref}>
      {children}
    </div>
  )
}
function Panels() {
  const os = useDesk(),
    { panel } = os
  if (!panel) return null
  if (panel === 'start' || panel === 'search') return <Start key={panel} />
  if (panel === 'sync')
    return (
      <Panel name="BrowserOS" className="side pad">
        <Sync />
      </Panel>
    )
  if (panel === 'quick')
    return (
      <Panel name="Schnelleinstellungen" className="side pad">
        <Quick />
      </Panel>
    )
  if (panel === 'calendar')
    return (
      <Panel name="Benachrichtigungen und Kalender" className="side scroll pad">
        <Notifications />
      </Panel>
    )
  return (
    <Panel key={panel} name="Aktive Anwendungen" className="overview pad scroll">
      <Overview app={panel === 'overview' ? undefined : panel} />
    </Panel>
  )
}
/**
 * Builds the start menu once out of sight while nothing else happens. On a weak phone the first time takes twice as
 * long as the next ones, because its code has not run yet.
 */
export function rehearse(desk: Desk) {
  const root = createRoot(document.createElement('div')),
    idle = window.requestIdleCallback || ((f: () => void) => setTimeout(f, 200))
  idle(() => {
    root.render(
      <Context.Provider value={desk}>
        <Start />
      </Context.Provider>,
    )
    setTimeout(() => root.unmount(), 1000)
  })
}
export const Shell = memo(function Shell() {
  const os = useDesk()
  useEffect(() => {
    let from: HTMLElement | null = null
    const keys = (e: KeyboardEvent) => {
      if (document.querySelector('dialog')) return
      const open = (panel: string) => {
        e.preventDefault()
        if (!os.panel) from = document.activeElement as HTMLElement
        toggle(os, panel)
      }
      if (e.ctrlKey && e.key === 'Escape') open('start')
      else if (e.key === 'Escape' && os.panel) {
        const opener = from?.isConnected
          ? from
          : document.querySelector<HTMLElement>('.bar [aria-expanded=true]')
        from = null
        const back = () => opener?.focus({ preventScroll: true })
        back()
        if (opener?.matches('iframe') && document.activeElement !== opener)
          // Firefox gives a page in a frame no focus while a key is handled
          setTimeout(() => (back(), os.show('')))
        else os.show('')
      }
      if (e.ctrlKey && e.key === ' ') open('search')
      if (e.ctrlKey && e.shiftKey && e.key?.toLowerCase() === 'k') {
        e.preventDefault()
        os.launch('tasks')
      }
      // Alt writes characters in fields on many keyboards, Ctrl and Alt together are AltGr.
      if (!e.altKey || e.ctrlKey || editable(e.target)) return
      const key = (/^[a-z]$/i.test(e.key) ? e.key : e.code.replace('Key', '')).toLowerCase()
      if (key === 'd') {
        e.preventDefault()
        showDesktop(os)
      }
      if (key === 'q') open('overview')
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [])
  return (
    <>
      <Bar />
      <Panels />
    </>
  )
})
