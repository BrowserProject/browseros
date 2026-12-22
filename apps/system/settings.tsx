import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Monitor,
  Paintbrush,
  User,
  HardDrive,
  Shield,
  Languages,
  Accessibility,
  AppWindow,
  Cloud,
  Check,
  Maximize2,
} from 'lucide-react'
import {
  AppIcon,
  useOS,
  type OS,
  type Props,
  chooseFile,
  download,
  wallpapers,
  label,
  installed,
  allApps,
} from '../desktop/model.tsx'
import { used, folderPath, free, byId, formatSize, isImage, lineage } from '../../packages/files/index.ts'
import { maxFile } from '../../packages/contracts/index.ts'
import { api } from '../../packages/sync/index.ts'
import { layout, resume, type Process } from '../../packages/core/index.ts'
import { local } from '../../packages/core/local.ts'
import { askName, begin, halt, load, plain, write } from './files.ts'
import { useStrip } from './strip.ts'
import { zipper } from './archive.tsx'
const walls: Record<string, string> = {
  bloom: 'Blüte',
  dusk: 'Abendrot',
  night: 'Nacht',
  mint: 'Mint',
  slate: 'Schiefer',
}
const colors: Record<string, string> = {
  '#0967ce': 'Blau',
  '#6639c8': 'Violett',
  '#ba2468': 'Himbeere',
  '#04755c': 'Grün',
  '#d0440c': 'Orange',
}
const locales: Record<string, string> = {
  'de-DE': 'Deutsch (Deutschland)',
  'de-CH': 'Deutsch (Schweiz)',
  'en-US': 'Englisch (USA)',
  'fr-FR': 'Französisch (Frankreich)',
}
const pages = {
  Personalisierung: Paintbrush,
  System: Monitor,
  Konto: User,
  Speicher: HardDrive,
  Apps: AppWindow,
  Datenschutz: Shield,
  'Zeit & Sprache': Languages,
  Barrierefreiheit: Accessibility,
}
/** The browser names itself in a way nobody wants to read. */
function device(agent: string) {
  const browser = [
      ['Edg', 'Edge'],
      ['OPR/', 'Opera'],
      ['SamsungBrowser', 'Samsung Internet'],
      ['Firefox', 'Firefox'],
      ['FxiOS', 'Firefox'],
      ['Chrome', 'Chrome'],
      ['CriOS', 'Chrome'],
      ['Safari', 'Safari'],
    ].find(([mark]) => agent.includes(mark))?.[1],
    system = [
      ['iPhone', 'iPhone'],
      ['iPad', 'iPad'],
      ['Android', 'Android'],
      ['Windows', 'Windows'],
      ['Mac OS', 'Mac'],
      ['CrOS', 'ChromeOS'],
      ['Linux', 'Linux'],
    ].find(([mark]) => agent.includes(mark))?.[1]
  return [browser, system].filter(Boolean).join(' · ') || agent
}
function Row({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div className="card row">
      <div className="grow">
        {title}
        {note && <small>{note}</small>}
      </div>
      {children}
    </div>
  )
}
function Toggle({
  title,
  value,
  change,
}: {
  title: string
  value: boolean
  change: (v: boolean) => unknown
}) {
  return (
    <label className="card row">
      <span className="grow">{title}</span>
      <input type="checkbox" role="switch" checked={value} onChange={(e) => change(e.target.checked)} />
    </label>
  )
}
// More than 400 options, which stay the same while the desktop around them changes
const Zones = memo(function Zones({ value, change }: { value: string; change: (v: string) => void }) {
  const all = Intl.supportedValuesOf?.('timeZone') || []
  return (
    <select aria-label="Zeitzone" value={value} onChange={(e) => change(e.target.value)}>
      <option value="">Automatisch</option>
      {[...new Set(['UTC', ...(value ? [value] : []), ...all])].map((k) => (
        <option key={k}>{k}</option>
      ))}
    </select>
  )
})
export function SettingsApp({ p }: Props) {
  const os = useOS(),
    { state } = os,
    s = state.settings
  // The page belongs to the window, so that other apps can open one and a restored window finds it again
  const page = p.folder && Object.hasOwn(pages, p.folder) ? p.folder : 'Personalisierung'
  const area = useRef<HTMLDivElement>(null),
    side = useStrip<HTMLElement>(page),
    leaving = useRef<AbortController>(null),
    live = useRef(os)
  live.current = os
  const [step, show] = useState('')
  const taken = useMemo(() => used(state), [state.items, state.storage]),
    largest = useMemo(
      () =>
        state.items
          .filter((i) => !i.folder)
          .sort((a, b) => b.size - a.size)
          .slice(0, 15),
      [state.items],
    )
  const [zone] = useState(() => (timezone: string) => void live.current.set({ timezone }))
  useEffect(() => {
    area.current!.scrollTop = 0
  }, [page])
  useEffect(() => () => leaving.current?.abort(), [])
  async function exportData() {
    const control = (leaving.current = new AbortController()),
      { signal } = control,
      done = begin(control)
    const zip = zipper(signal),
      lost: string[] = [],
      names = new Set<string>()
    const add = async (path: string, data: Blob) => {
      const name = free(names, path, Infinity)
      names.add(name.toLowerCase())
      await zip.ask({ add: data, name })
    }
    show('Wird gepackt …')
    try {
      const { id, name, items, storage, installed } = state,
        known = byId(items),
        files = items.filter((i) => !i.folder)
      const account = JSON.stringify({ id, name, settings: s, items, storage, installed })
      await add('Konto.json', new Blob([account]))
      for (const [n, i] of files.entries()) {
        show('Datei ' + (n + 1) + ' von ' + files.length)
        const path = lineage(items, i.id, known)
        const data = await load(i, signal).catch((e) => {
          // One damaged file must not keep all the others from being exported
          if (signal.aborted || !(e.status >= 400) || e.status === 401) throw e
          lost.push(i.name)
        })
        if (data)
          await add(
            [path.some((a) => a.trash) ? 'Papierkorb' : 'Dateien', ...path.map((a) => a.name)].join('/'),
            data,
          )
      }
      const url = URL.createObjectURL(await zip.ask<Blob>({ end: true }))
      download(url, 'BrowserOS.zip')
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      if (lost.length)
        void os.ask({
          title: 'Export unvollständig',
          message: 'Diese Dateien ließen sich nicht laden:\n' + lost.join('\n'),
        })
    } catch (e) {
      if (!signal.aborted) os.notify('Export abgebrochen: ' + plain(e))
    } finally {
      zip.stop()
      done()
      show('')
    }
  }
  async function wallpaper() {
    const [f] = await chooseFile('image/*')
    if (!f) return
    if (!isImage(f.name)) return os.notify('Möglich sind Bilder als JPG, PNG, WebP, AVIF, GIF oder BMP.')
    if (f.size > maxFile) return os.notify('Das Bild ist größer als ' + formatSize(maxFile) + '.')
    try {
      const r = await write(os, { type: 'write', name: f.name, parent: 'pictures' }, f)
      if (r.id) await os.set({ wallpaper: r.id })
      else os.notify('Offline vorgemerkt. Das Bild lässt sich nach der Übertragung als Hintergrund wählen.')
    } catch (e) {
      os.notify(plain(e))
    }
  }
  return (
    <div className="split settings">
      <aside ref={side}>
        <div className="row profile">
          <div className="avatar">{Array.from(state.name)[0]?.toUpperCase()}</div>
          <strong>{state.name}</strong>
        </div>
        {Object.entries(pages).map(([title, I]) => (
          <button
            className={page === title ? 'selected' : ''}
            aria-current={page === title ? 'page' : undefined}
            key={title}
            onClick={() => os.patch(p.pid, { folder: title })}
          >
            <I />
            <span>{title}</span>
          </button>
        ))}
      </aside>
      <div className="scroll grow pad" ref={area}>
        <h2>{page}</h2>
        {page === 'Personalisierung' && (
          <>
            <div className="looks">
              <div className="preview" />
              <div>
                <h3>Hintergrund</h3>
                <div className="swatches">
                  {Object.entries(wallpapers).map(([id, b]) => (
                    <button
                      key={id}
                      title={walls[id]}
                      aria-label={walls[id]}
                      aria-pressed={s.wallpaper === id}
                      style={{ background: b + ' center / cover' }}
                      onClick={() => os.set({ wallpaper: id })}
                    >
                      {s.wallpaper === id && <Check />}
                    </button>
                  ))}
                </div>
                <button onClick={wallpaper}>Eigenes Bild auswählen</button>
              </div>
            </div>
            <Row title="Design">
              <select
                aria-label="Design"
                value={s.theme}
                onChange={(e) => os.set({ theme: e.target.value as typeof s.theme })}
              >
                <option value="light">Hell</option>
                <option value="dark">Dunkel</option>
                <option value="auto">System</option>
              </select>
            </Row>
            <Row title="Akzentfarbe">
              <div className="row">
                {Object.keys(colors).map((c) => (
                  <button
                    title={colors[c]}
                    aria-label={colors[c]}
                    aria-pressed={s.accent === c}
                    className="color"
                    key={c}
                    style={{ background: c }}
                    onClick={() => os.set({ accent: c })}
                  >
                    {s.accent === c && <Check />}
                  </button>
                ))}
              </div>
            </Row>
            <Toggle title="Taskleiste links ausrichten" value={s.left} change={(left) => os.set({ left })} />
            <Toggle title="Desktopsymbole anzeigen" value={s.icons} change={(icons) => os.set({ icons })} />
          </>
        )}
        {page === 'System' && (
          <>
            <Row
              title="BrowserOS"
              note={
                state.config.mode === 'hosted'
                  ? 'Hosted'
                  : state.config.mode === 'dev'
                    ? 'Entwicklungsmodus'
                    : 'Self-Hosted'
              }
            >
              <AppIcon id="start" size={36} />
            </Row>
            <Toggle
              title="Systemfenster wiederherstellen"
              value={s.restore}
              change={(restore) => os.set({ restore })}
            />
            <Toggle
              title="Benachrichtigungen und Medien stummschalten"
              value={s.mute}
              change={(mute) => os.set({ mute })}
            />
            <Row
              title="Tastenkürzel"
              note="Strg + Leertaste · Suche | Alt + Q · Fensterübersicht | Alt + D · Desktop | Strg + Umschalt + K · Task-Manager"
            >
              <button onClick={() => os.launch('tasks')}>Task-Manager</button>
            </Row>
            <Row title="Arbeitsbereiche">
              <button onClick={() => os.launch('space')}>Verwalten</button>
            </Row>
            <Row title="Lizenzen" note="Verwendete Software und Schriften">
              <button onClick={() => window.open('/licenses.txt', '_blank', 'noopener')}>Anzeigen</button>
              {state.config.engine && (
                <button
                  onClick={() =>
                    window.open(
                      state.config.browser + '/engine/THIRD_PARTY_NOTICES.txt',
                      '_blank',
                      'noopener',
                    )
                  }
                >
                  Browser Lite
                </button>
              )}
            </Row>
            <Row title="Synchronisierung" note={os.online ? 'Verbunden' : 'Offline'}>
              <button onClick={os.refresh}>
                <Cloud />
                Aktualisieren
              </button>
            </Row>
          </>
        )}
        {page === 'Konto' && (
          <>
            <Row
              title={state.name}
              note={state.guest ? 'Gastsitzung auf diesem Gerät' : 'BrowserOS-ID · ' + state.id}
            >
              <button onClick={() => os.logout()}>{state.guest ? 'Anmelden' : 'Abmelden'}</button>
            </Row>
            <h3>Geräte und Sitzungen</h3>
            {state.sessions.map((t) => (
              <Row key={t.id} title={t.current ? 'Dieses Gerät' : 'Weitere Sitzung'} note={device(t.label)}>
                {!t.current && (
                  <button
                    onClick={async () => {
                      await api('revoke', { id: t.id })
                      await os.refresh()
                    }}
                  >
                    Widerrufen
                  </button>
                )}
              </Row>
            ))}
            <Row title="Daten herunterladen" note="Alle Dateien und Einstellungen als ZIP-Archiv">
              {step && <span role="status">{step}</span>}
              {step ? (
                <button onClick={() => leaving.current?.abort()}>Abbrechen</button>
              ) : (
                <button onClick={exportData}>Exportieren</button>
              )}
            </Row>
            {!state.guest && (
              <Row title="BrowserOS-Kontodaten löschen">
                <button
                  onClick={async () => {
                    const { name } = state
                    if (
                      !(await os.ask({
                        title: 'Konto „' + name + '“ löschen?',
                        message:
                          'Alle Dateien und Einstellungen dieses Kontos werden entfernt, auf allen Geräten. Veröffentlichte Apps bleiben im Store.',
                        ok: 'Weiter',
                        danger: true,
                      }))
                    )
                      return
                    const typed = await os.ask({
                      title: 'Endgültig löschen',
                      message: 'Gib zur Bestätigung den Namen des Kontos ein: ' + name,
                      input: '',
                      ok: 'Konto löschen',
                      danger: true,
                    })
                    if (typed === null) return
                    if (typed.trim() !== name)
                      return os.notify('Der Name stimmt nicht. Es wurde nichts gelöscht.')
                    await halt()
                    await api('delete', {})
                    local.set('signedOut', '1')
                    await os.end(true)
                    for (const p of os.processes) os.patch(p.pid, { dirty: false })
                    location.reload()
                  }}
                >
                  Löschen
                </button>
              </Row>
            )}
          </>
        )}
        {page === 'Speicher' && (
          <>
            <Row title="BrowserOS (C:)" note={formatSize(taken) + ' von ' + formatSize(state.quota)}>
              <progress aria-label="Belegter Speicher" max={state.quota} value={taken} />
            </Row>
            <Row title="Papierkorb">
              <button onClick={() => os.launch('trash')}>Öffnen</button>
            </Row>
            <h3>Größte Dateien</h3>
            {largest.map((i) => (
              <Row
                key={i.id}
                title={i.name}
                note={i.trash ? 'Papierkorb' : folderPath(state.items, i.parent)}
              >
                {formatSize(i.size)}
              </Row>
            ))}
            {!largest.length && <p>Noch keine Dateien vorhanden.</p>}
          </>
        )}
        {page === 'Apps' && (
          <>
            <Row title="Installierte Apps">
              <button onClick={() => os.launch('store')}>Store öffnen</button>
            </Row>
            <h3>Standard-Apps</h3>
            {[
              ...new Set([
                '.txt',
                '.md',
                '.png',
                '.jpg',
                '.mp4',
                ...installed(state).flatMap((r) => r.manifest.fileTypes || []),
              ]),
            ].map((ext) => (
              <Row title={ext} key={ext}>
                <select
                  aria-label={'Standard-App für ' + ext}
                  value={s.defaults[ext] || ''}
                  onChange={(e) => {
                    const defaults = { ...s.defaults }
                    if (e.target.value) defaults[ext] = e.target.value
                    else delete defaults[ext]
                    void os.set({ defaults })
                  }}
                >
                  <option value="">Automatisch</option>
                  {[
                    'editor',
                    'viewer',
                    'player',
                    ...installed(state)
                      .filter((r) => r.manifest.fileTypes?.includes(ext))
                      .map((r) => r.manifest.id),
                  ].map((id) => (
                    <option key={id} value={id}>
                      {label(state, id)}
                    </option>
                  ))}
                </select>
              </Row>
            ))}
          </>
        )}
        {page === 'Datenschutz' && (
          <>
            <h3>Aktive Freigaben</h3>
            <p>Das Beenden einer App entzieht ihre laufenden Zugriffe.</p>
            {!os.processes.some((t) => t.grants?.length || t.app === 'browser') && (
              <p className="dim">Zurzeit hat keine App eine Freigabe.</p>
            )}
            {os.processes
              .filter((t) => t.grants?.length || t.app === 'browser')
              .map((t) => (
                <Row
                  key={t.pid}
                  title={label(state, t.app)}
                  note={t.grants?.join(', ') || 'Browser-Verbindung'}
                >
                  <button onClick={() => end(os, t)}>Entziehen</button>
                </Row>
              ))}
            {installed(state).map((r) => (
              <Row key={r.hash} title={r.manifest.name} note={r.manifest.permissions.join(', ')}>
                <button onClick={() => os.launch('store')}>Verwalten</button>
              </Row>
            ))}
          </>
        )}
        {page === 'Zeit & Sprache' && (
          <>
            <Row title="Sprache für Datum und Uhrzeit">
              <select
                aria-label="Sprache für Datum und Uhrzeit"
                value={s.locale}
                onChange={(e) => os.set({ locale: e.target.value })}
              >
                {Object.entries(locales).map(([k, name]) => (
                  <option key={k} value={k}>
                    {name}
                  </option>
                ))}
              </select>
            </Row>
            <Row title="Zeitzone">
              <Zones value={s.timezone} change={zone} />
            </Row>
          </>
        )}
        {page === 'Barrierefreiheit' && (
          <>
            <Toggle
              title="Animationen reduzieren"
              value={s.reduced}
              change={(reduced) => os.set({ reduced })}
            />
            <Toggle title="Hoher Kontrast" value={s.contrast} change={(contrast) => os.set({ contrast })} />
            <Row title="Skalierung auf diesem Gerät">
              <select
                aria-label="Skalierung"
                value={s.scale}
                onChange={(e) => os.set({ scale: Number(e.target.value) })}
              >
                {[80, 90, 100, 110, 125, 150].map((n) => (
                  <option value={n} key={n}>
                    {n}%
                  </option>
                ))}
              </select>
            </Row>
          </>
        )}
      </div>
    </div>
  )
}
/** Ends an app at once. Asks first if that costs somebody their work. */
async function end(os: OS, t: Process) {
  if (
    t.dirty &&
    !(await os.ask({
      title: 'Ungespeicherte Änderungen',
      message: 'Änderungen in ' + (t.title || label(os.state, t.app)) + ' verwerfen und die App beenden?',
      ok: 'Verwerfen',
      danger: true,
    }))
  )
    return false
  await os.close(t.pid, true)
  return true
}
export function Tasks() {
  const os = useOS(),
    { state } = os
  // By start: the list of processes follows the focus and would jump under the pointer
  const list = os.processes.toSorted((a, b) => a.started - b.started || a.pid.localeCompare(b.pid)),
    sizes = useMemo(
      () =>
        new Map(
          Object.entries(state.storage).map(([id, data]) => [id, new Blob([JSON.stringify(data)]).size]),
        ),
      [state.storage],
    )
  return (
    <div className="scroll pad fill">
      <h2>Prozesse ({list.length})</h2>
      <p className="dim">
        BrowserOS · {os.busy ? os.busy + ' laufende Änderungen' : 'Keine laufenden Änderungen'}
      </p>
      {list.map((t) => {
        const name = label(state, t.app)
        return (
          <div className="card row task" key={t.pid}>
            <AppIcon id={t.app} size={32} />
            <div className="grow">
              {name} · {t.min ? 'Minimiert' : t.ready === false ? 'Startet' : 'Aktiv'}
              {t.dirty && ' · Ungespeichert'}
              {t.title && t.title !== name && <small>{t.title}</small>}
              <small>
                {t.pid.slice(0, 8)} · {new Date(t.started).toLocaleTimeString(state.settings.locale)} ·{' '}
                {installed(state).find((r) => r.manifest.id === t.app)?.manifest.version || 'System'}
                {sizes.has(t.app) && ' · ' + formatSize(sizes.get(t.app)!) + ' App-Daten'}
              </small>
              {t.grants?.join(', ')}
            </div>
            <div className="row">
              <button
                title="Aktivieren"
                onClick={() => {
                  os.switchTo(t.workspace)
                  os.focus(t.pid)
                }}
              >
                <Maximize2 />
              </button>
              <button onClick={() => os.close(t.pid)}>Schließen</button>
              <button
                onClick={async () => {
                  if (await end(os, t))
                    os.launch({ app: t.app, file: t.file, folder: t.folder, service: t.service })
                }}
              >
                Neustart
              </button>
              <button title="Sofort beenden, ohne die App zu fragen" onClick={() => end(os, t)}>
                Beenden
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
export function Spaces({ p }: Props) {
  const os = useOS(),
    s = os.state.settings
  const [error, fail] = useState('')
  const others = os.processes.filter((w) => w.workspace === os.workspace && w.pid !== p.pid && !w.service)
  const size = () => {
    const area = document.querySelector('.work')!
    return { w: area.clientWidth, h: area.clientHeight }
  }
  async function set(spaces: typeof s.spaces) {
    fail('')
    try {
      await os.set({ spaces })
    } catch (e) {
      fail(plain(e))
    }
  }
  async function keep() {
    if (s.spaces.length >= 30) return fail('Mehr als 30 Arbeitsbereiche sind nicht möglich.')
    if (others.length > 24) return fail('Mehr als 24 Fenster lassen sich nicht speichern.')
    const windows = layout(others, size())
    const name = await askName(
      os,
      'Arbeitsbereich speichern',
      'Projekt ' + (s.spaces.length + 1),
      'Speichern',
    )
    if (name) await set([...s.spaces, { name, windows }])
  }
  async function drop(space: (typeof s.spaces)[number]) {
    if (
      await os.ask({
        title: 'Arbeitsbereich entfernen?',
        message: '„' + space.name + '“ wird entfernt. Deine Dokumente bleiben erhalten.',
        ok: 'Entfernen',
        danger: true,
      })
    )
      await set(s.spaces.filter((x) => x !== space))
  }
  return (
    <div className="pad scroll fill">
      <h2>Arbeitsbereiche</h2>
      <p>
        Speichert geöffnete Dokumente und die relative Fensteranordnung. Private Verbindungen und
        Zugriffsrechte bleiben auf diesem Gerät.
      </p>
      <button className="primary" disabled={!others.length} onClick={keep}>
        Aktuellen Desktop speichern
      </button>
      {!others.length && <p className="dim">Öffne zuerst die Fenster, die dazugehören.</p>}
      {error && <p role="alert">{error}</p>}
      {s.spaces.map((space, index) => (
        <Row title={space.name} note={space.windows.length + ' Fenster'} key={index}>
          <button
            onClick={() => {
              for (const w of resume(space.windows, size(), os.workspace))
                if (allApps(os.state).includes(w.app)) os.launch(w)
            }}
          >
            Öffnen
          </button>
          <button onClick={() => drop(space)}>Entfernen</button>
        </Row>
      ))}
    </div>
  )
}
