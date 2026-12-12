import { useState, useEffect } from 'react'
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
import { AppIcon, allApps, label, useOS, type Menu } from './model.tsx'
import { FileIcon } from '../system/explorer.tsx'
import type { Setter } from './workspace.tsx'
function Calendar({ now }: { now: Date }) {
  const [offset, change] = useState(0),
    first = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  return (
    <div className="calendar">
      <div className="row">
        <strong>{first.toLocaleDateString('de', { month: 'long', year: 'numeric' })}</strong>
        <span className="grow" />
        <button onClick={() => change(offset - 1)}>
          <ChevronLeft />
        </button>
        <button onClick={() => change(offset + 1)}>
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
export function Shell({
  panel,
  show,
  logs,
  clearLogs,
  replace,
}: {
  panel: string
  show: (s: string) => void
  logs: string[]
  clearLogs: () => void
  replace: Setter
}) {
  const os = useOS(),
    { state, processes } = os,
    s = state.settings
  const [now, tick] = useState(new Date()),
    [query, search] = useState(''),
    [fullscreen, full] = useState(!!document.fullscreenElement)
  const [count, spaces] = useState(2)
  const current = processes.filter((p) => p.workspace === os.workspace)
  const toggle = (key: string) => {
    show(panel === key ? '' : key)
    search('')
  }
  const focused = current.filter((p) => !p.min).at(-1)
  const visible = allApps(state)
  const pinned = s.pins.filter((k) => visible.includes(k))
  const group = Array.from(new Set([...pinned, ...current.map((p) => p.app)]))
  const options = { timeZone: s.timezone || undefined }
  const time = now.toLocaleTimeString(s.locale, { ...options, hour: '2-digit', minute: '2-digit' })
  const date = now.toLocaleDateString(s.locale, {
    ...options,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
  const status = os.busy ? 'Synchronisiert …' : os.online ? 'Synchronisiert' : 'Offline'
  function minimize() {
    const hide = current.some((p) => !p.min)
    replace((l) => l.map((p) => (p.workspace === os.workspace ? { ...p, min: hide } : p)))
    show('')
  }
  function appMenu(id: string): Menu {
    return [
      ['Öffnen', () => os.launch(id)],
      [
        pinned.includes(id) ? 'Von Taskleiste lösen' : 'An Taskleiste anheften',
        () => os.set({ pins: pinned.includes(id) ? pinned.filter((k) => k !== id) : [...pinned, id] }),
      ],
      !s.shortcuts.includes(id)
        ? ['Auf Desktop ablegen', () => os.set({ shortcuts: [...s.shortcuts, id] })]
        : null,
      ...current
        .filter((p) => p.app === id)
        .map((p) => [p.title || label(state, id), () => os.focus(p.pid)] as [string, () => void]),
      current.some((p) => p.app === id)
        ? [
            'Alle Fenster schließen',
            async () => {
              for (const p of current.filter((p) => p.app === id)) await os.close(p.pid)
            },
          ]
        : null,
    ]
  }
  useEffect(() => {
    const t = setInterval(() => tick(new Date()), 1000)
    const listener = () => full(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', listener)
    return () => {
      clearInterval(t)
      document.removeEventListener('fullscreenchange', listener)
    }
  }, [])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (document.querySelector('dialog')) return
      if (e.key === 'Escape') show('')
      if (e.ctrlKey && e.key === 'Escape') {
        e.preventDefault()
        toggle('start')
      }
      if (e.ctrlKey && e.key === ' ') {
        e.preventDefault()
        toggle('search')
      }
      if (e.altKey && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        minimize()
      }
      if (e.altKey && e.key.toLowerCase() === 'q') {
        e.preventDefault()
        toggle('overview')
      }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        os.launch('tasks')
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const q = query.trim().toLowerCase()
  const matches = [...pinned, ...visible.filter((k) => !pinned.includes(k))].filter((id) =>
    label(state, id).toLowerCase().includes(q),
  )
  const files = q
    ? state.items.filter((i) => !i.trash && i.name.toLowerCase().includes(q)).slice(0, 8)
    : s.recent
        .map((id) => state.items.find((i) => i.id === id && !i.trash))
        .filter((i) => !!i)
        .slice(0, 6)
  const start = panel === 'start' || panel === 'search'
  return (
    <>
      <div
        className={'bar glass ' + (s.left ? 'left' : '')}
        onContextMenu={(e) =>
          os.menu(e, [
            ['Task-Manager', () => os.launch('tasks')],
            ['Taskleisteneinstellungen', () => os.launch('settings')],
          ])
        }
      >
        {!s.left && (
          <button className="sync" onClick={() => toggle('sync')} title={status}>
            {os.online ? <AppIcon id="cloud" size={34} /> : <CloudOff />}
            <span>
              BrowserOS<small>{status}</small>
            </span>
          </button>
        )}
        <div className="dock">
          <button
            title="Start"
            aria-label="Start"
            className={panel === 'start' ? 'on' : ''}
            onClick={() => toggle('start')}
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
          <button className="searchbox" onClick={() => toggle('search')} aria-label="Suchen">
            <Search size={18} />
            <span>Suchen</span>
          </button>
          <button
            aria-label="Aktive Anwendungen"
            title="Aktive Anwendungen"
            onClick={() => toggle('overview')}
          >
            <PanelsTopLeft size={23} />
          </button>
          {group.map((id) => {
            const runs = current.filter((p) => p.app === id),
              active = focused?.app === id
            return (
              <button
                key={id}
                title={label(state, id)}
                aria-label={label(state, id)}
                className={(runs.length ? 'running ' : '') + (active ? 'on' : '')}
                draggable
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
                  else if (runs.length > 1) toggle(id)
                  else if (active) os.patch(runs[0].pid, { min: true })
                  else os.focus(runs[0].pid)
                }}
                onContextMenu={(e) => os.menu(e, appMenu(id))}
              >
                <AppIcon id={id} size={28} />
              </button>
            )
          })}
        </div>
        <div className="tray">
          <button aria-label="Weitere Symbole" onClick={() => toggle('sync')}>
            <ChevronUp size={16} />
          </button>
          <button className="lang" onClick={() => os.launch({ app: 'settings', folder: 'Zeit & Sprache' })}>
            {s.locale.startsWith('de') ? 'DEU' : s.locale === 'fr-FR' ? 'FRA' : 'ENG'}
          </button>
          <button className="quickBtn" title="Schnelleinstellungen" onClick={() => toggle('quick')}>
            {os.online ? <Wifi /> : <WifiOff />}
            {s.mute ? <VolumeX /> : <Volume2 />}
          </button>
          <button className="time" onClick={() => toggle('calendar')}>
            <span>
              {time}
              <br />
              {date}
            </span>
            <Bell size={16} fill={logs.length ? 'currentColor' : 'none'} />
          </button>
          <button
            className="showdesk"
            title="Desktop anzeigen"
            aria-label="Desktop anzeigen"
            onClick={minimize}
          />
        </div>
      </div>
      {start && (
        <div className={'panel glass start ' + (s.left ? 'fromleft' : '')}>
          <label className="search">
            <Search />
            <input
              autoFocus
              placeholder="Apps und Dateien suchen"
              value={query}
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (matches[0]) os.launch(matches[0])
                  else if (files[0]) os.open(files[0])
                }
              }}
            />
          </label>
          <div className="startApps scroll">
            <h3>{q ? 'Suchergebnisse' : 'Alle Apps'}</h3>
            <div className="appgrid">
              {matches.map((id) => (
                <button key={id} onClick={() => os.launch(id)} onContextMenu={(e) => os.menu(e, appMenu(id))}>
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
              <button onClick={() => os.logout(true)} title="Sperren">
                <Lock />
              </button>
            )}
            <button
              title="Ein- oder abmelden"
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
        </div>
      )}
      {panel === 'sync' && (
        <div className="panel side glass pad">
          <h3>BrowserOS</h3>
          <p>
            {status} · {state.name}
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
        </div>
      )}
      {panel === 'quick' && (
        <div className="panel side glass pad">
          <div className="tiles">
            <button className={os.online ? 'on' : ''} onClick={() => toggle('sync')}>
              <Wifi />
              {os.online ? 'Verbunden' : 'Offline'}
            </button>
            <button
              className={s.theme === 'dark' ? 'on' : ''}
              onClick={() => os.set({ theme: s.theme === 'dark' ? 'light' : 'dark' })}
            >
              {s.theme === 'dark' ? <Moon /> : <Sun />}Design
            </button>
            <button
              onClick={() =>
                fullscreen ? document.exitFullscreen() : document.documentElement.requestFullscreen()
              }
            >
              {fullscreen ? <Minimize /> : <Maximize />}Vollbild
            </button>
          </div>
          <div className="row sound">
            <button onClick={() => os.set({ mute: !s.mute })}>{s.mute ? <VolumeX /> : <Volume2 />}</button>
            <input
              aria-label="Medienlautstärke"
              type="range"
              value={s.mute ? 0 : s.volume}
              onChange={(e) => os.set({ volume: +e.target.value, mute: false })}
            />
            <button onClick={() => os.launch('settings')}>
              <Settings />
            </button>
          </div>
        </div>
      )}
      {panel === 'calendar' && (
        <div className="panel glass side scroll pad">
          <div className="row">
            <h3>Benachrichtigungen</h3>
            <span className="grow" />
            {!!logs.length && (
              <button onClick={clearLogs}>
                <Check />
              </button>
            )}
          </div>
          {!logs.length && <p className="dim">Keine neuen Benachrichtigungen</p>}
          {logs.map((l, i) => (
            <p key={i}>{l}</p>
          ))}
          <hr />
          <Calendar now={now} />
        </div>
      )}
      {(panel === 'overview' || group.includes(panel)) && (
        <div className="panel glass overview pad scroll">
          <div className="row">
            {Array.from({ length: count }, (_, i) => (
              <button key={i} className={os.workspace === i ? 'primary' : ''} onClick={() => os.switchTo(i)}>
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
            .filter((p) => panel === 'overview' || p.app === panel)
            .map((p) => (
              <button className="line" key={p.pid} onClick={() => os.focus(p.pid)}>
                <AppIcon id={p.app} />
                {p.title || label(state, p.app)}
              </button>
            ))}
          {!current.length && <p className="dim">Keine offenen Fenster</p>}
          <button className="row" onClick={() => os.launch('space')}>
            <PanelTop />
            Arbeitsbereiche
          </button>
        </div>
      )}
    </>
  )
}
