import { useState, useEffect, type ReactNode } from 'react'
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
import { zipSync, strToU8 } from 'fflate'
import {
  AppIcon,
  useOS,
  type Props,
  chooseFile,
  download,
  wallpapers,
  label,
  installed,
  allApps,
} from '../desktop/model.tsx'
import { used, formatSize, isImage } from '../../packages/files/index.ts'
import { api, root, readFile } from '../../packages/sync/index.ts'
import { layout, resume } from '../../packages/core/index.ts'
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
    <Row title={title}>
      <input
        type="checkbox"
        aria-label={title}
        role="switch"
        checked={value}
        onChange={(e) => change(e.target.checked)}
      />
    </Row>
  )
}
export function SettingsApp({ p }: Props) {
  const os = useOS(),
    { state } = os,
    s = state.settings
  const [page, select] = useState(p.folder || 'Personalisierung')
  useEffect(() => {
    if (p.folder) select(p.folder)
  }, [p.folder])
  async function exportData() {
    const zip: Record<string, Uint8Array> = {
      'Konto.json': strToU8(
        JSON.stringify({
          settings: s,
          items: state.items,
          storage: state.storage,
          installed: state.installed,
        }),
      ),
    }
    for (const i of state.items.filter((i) => !i.folder))
      zip['Dateien/' + i.id + '/' + i.name] = new Uint8Array(await (await readFile(i.id)).arrayBuffer())
    const url = URL.createObjectURL(new Blob([new Uint8Array(zipSync(zip))]))
    download(url, 'BrowserOS.zip')
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
  return (
    <div className="split settings">
      <aside>
        <div className="row profile">
          <div className="avatar">{state.name[0].toUpperCase()}</div>
          <strong>{state.name}</strong>
        </div>
        {Object.entries(pages).map(([title, I]) => (
          <button className={page === title ? 'selected' : ''} key={title} onClick={() => select(title)}>
            <I />
            {title}
          </button>
        ))}
      </aside>
      <div className="scroll grow pad">
        <h2>{page}</h2>
        {page === 'Personalisierung' && (
          <>
            <div className="looks">
              <div className="preview" />
              <div>
                <h4>Hintergrund</h4>
                <div className="swatches">
                  {Object.entries(wallpapers).map(([id, b]) => (
                    <button
                      key={id}
                      title={id}
                      style={{ background: b + ' center / cover' }}
                      onClick={() => os.set({ wallpaper: id })}
                    >
                      {s.wallpaper === id && <Check />}
                    </button>
                  ))}
                </div>
                <button
                  onClick={async () => {
                    const [f] = await chooseFile('image/*')
                    if (f && isImage(f.name)) {
                      const r = await os.act({ type: 'write', name: f.name, parent: 'pictures' }, f)
                      await os.set({ wallpaper: r.id })
                    }
                  }}
                >
                  Eigenes Bild auswählen
                </button>
              </div>
            </div>
            <Row title="Design">
              <select value={s.theme} onChange={(e) => os.set({ theme: e.target.value as typeof s.theme })}>
                <option value="light">Hell</option>
                <option value="dark">Dunkel</option>
                <option value="auto">System</option>
              </select>
            </Row>
            <Row title="Akzentfarbe">
              <div className="row">
                {['#0967ce', '#6639c8', '#ba2468', '#04755c', '#d0440c'].map((c) => (
                  <button
                    aria-label={c}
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
              <Row key={t.id} title={t.current ? 'Dieses Gerät' : 'Weitere Sitzung'} note={t.label}>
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
            <Row title="Daten herunterladen">
              <button onClick={exportData}>Exportieren</button>
            </Row>
            {!state.guest && (
              <Row title="BrowserOS-Kontodaten löschen">
                <button
                  onClick={async () => {
                    if (
                      await os.ask({
                        title: 'Kontodaten löschen?',
                        message:
                          'Alle Dateien und Einstellungen werden entfernt. Veröffentlichte Apps bleiben im Store.',
                        ok: 'Löschen',
                        danger: true,
                      })
                    ) {
                      await api('delete', {})
                      location.reload()
                    }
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
            <Row title="BrowserOS (C:)" note={formatSize(used(state)) + ' von ' + formatSize(state.quota)}>
              <progress max={state.quota} value={used(state)} />
            </Row>
            <Row title="Papierkorb">
              <button onClick={() => os.launch('trash')}>Öffnen</button>
            </Row>
            {state.items
              .filter((i) => !i.folder)
              .sort((a, b) => b.size - a.size)
              .slice(0, 15)
              .map((i) => (
                <Row key={i.id} title={i.name}>
                  {formatSize(i.size)}
                </Row>
              ))}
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
            {os.processes
              .filter((t) => t.grants?.length || t.app === 'browser')
              .map((t) => (
                <Row
                  key={t.pid}
                  title={label(state, t.app)}
                  note={t.grants?.join(', ') || 'Browser-Verbindung'}
                >
                  <button onClick={() => os.close(t.pid, true)}>Entziehen</button>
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
              <select value={s.locale} onChange={(e) => os.set({ locale: e.target.value })}>
                {['de-DE', 'de-CH', 'en-US', 'fr-FR'].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </Row>
            <Row title="Zeitzone">
              <select value={s.timezone} onChange={(e) => os.set({ timezone: e.target.value })}>
                <option value="">Automatisch</option>
                {['UTC', ...Intl.supportedValuesOf('timeZone')].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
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
              <select value={s.scale} onChange={(e) => os.set({ scale: Number(e.target.value) })}>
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
export function Tasks() {
  const os = useOS(),
    { state } = os
  return (
    <div className="scroll pad">
      <h2>Prozesse ({os.processes.length})</h2>
      <p className="dim">BrowserOS · {os.busy} laufende Änderungen</p>
      {os.processes.map((t) => (
        <div className="card row" key={t.pid}>
          <AppIcon id={t.app} size={32} />
          <div className="grow">
            {label(state, t.app)} · {t.min ? 'Minimiert' : t.ready === false ? 'Startet' : 'Aktiv'}
            <small>
              {t.pid.slice(0, 8)} · {new Date(t.started).toLocaleTimeString()} ·{' '}
              {installed(state).find((r) => r.manifest.id === t.app)?.manifest.version || 'System'} ·{' '}
              {formatSize(new Blob([JSON.stringify(state.storage[t.app] || {})]).size)} App-Daten
            </small>
            {t.grants?.join(', ')}
          </div>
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
              await os.close(t.pid, true)
              os.launch({ app: t.app, file: t.file, folder: t.folder, service: t.service })
            }}
          >
            Neustart
          </button>
          <button onClick={() => os.close(t.pid, true)}>Beenden</button>
        </div>
      ))}
    </div>
  )
}
export function Spaces({ p }: Props) {
  const os = useOS(),
    s = os.state.settings
  const area = document.querySelector('.work')!,
    size = { w: area.clientWidth, h: area.clientHeight }
  return (
    <div className="pad scroll">
      <h2>Arbeitsbereiche</h2>
      <p>
        Speichert geöffnete Dokumente und die relative Fensteranordnung. Private Verbindungen und
        Zugriffsrechte bleiben auf diesem Gerät.
      </p>
      <button
        className="primary"
        onClick={async () => {
          const name = await os.ask({
            title: 'Arbeitsbereich speichern',
            input: 'Projekt ' + (s.spaces.length + 1),
          })
          if (name)
            await os.set({
              spaces: [
                ...s.spaces,
                {
                  name,
                  windows: layout(
                    os.processes.filter((w) => w.workspace === os.workspace && w.pid !== p.pid),
                    size,
                  ),
                },
              ],
            })
        }}
      >
        Aktuellen Desktop speichern
      </button>
      {s.spaces.map((space, index) => (
        <Row title={space.name} note={space.windows.length + ' Fenster'} key={index}>
          <button
            onClick={() => {
              for (const w of resume(space.windows, size, os.workspace)) {
                if (allApps(os.state).includes(w.app)) os.launch(w)
              }
            }}
          >
            Öffnen
          </button>
          <button onClick={() => os.set({ spaces: s.spaces.filter((x) => x !== space) })}>Entfernen</button>
        </Row>
      ))}
    </div>
  )
}
