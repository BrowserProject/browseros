import { useState, useEffect } from 'react'
import { Store as Bag, Library, Upload, ShieldCheck, Search, ArrowLeft } from 'lucide-react'
import { useOS, AppIcon, chooseFile, label, download, type Props } from '../desktop/model.tsx'
import { api, root } from '../../packages/sync/index.ts'
import type { Release } from '../../packages/contracts/index.ts'
export function Store({ p }: Props) {
  const os = useOS(),
    { state: s } = os
  const [page, tab] = useState('Entdecken'),
    [q, search] = useState(''),
    [detail, select] = useState(''),
    [description, describe] = useState('')
  useEffect(() => {
    if (p.folder) select(p.folder)
  }, [p.folder])
  const nav = [
    { title: 'Entdecken', I: Bag },
    { title: 'Bibliothek', I: Library },
    { title: 'Einreichen', I: Upload },
    ...(s.review ? [{ title: 'Prüfung', I: ShieldCheck }] : []),
  ]
  const releases = s.catalog.filter((r) => r.status === 'approved')
  const ids = Array.from(new Set(['browser', 'private', ...releases.map((r) => r.manifest.id)]))
  const change = async (r: Release, status: string) => {
    const reason = await os.ask({
      title: status === 'report' ? 'Problem melden' : 'Prüfentscheidung begründen',
      input: '',
      ok: 'Senden',
    })
    if (!reason) return
    await api('review', { hash: r.hash, status, reason })
    await os.refresh()
    os.notify('Gesendet')
  }
  function card(id: string) {
    const versions = releases.filter((r) => r.manifest.id === id),
      r = versions[0],
      manifest = r?.manifest
    const hash = r?.hash || 'system',
      isInstalled = s.installed[id]
    const name = label(s, id),
      description =
        r?.description ||
        (id === 'browser'
          ? 'Webseiten mit WebKit in einem eigenen Browserfenster öffnen.'
          : 'Freigegebene Dienste in deinem Tailscale-Netzwerk öffnen.')
    async function install(version = r) {
      if (
        !(await os.ask({
          title: name + ' installieren?',
          message:
            (version?.publisher || 'BrowserOS') +
            ' · ' +
            (version?.manifest.permissions.join(', ') || 'Betreiberintegration') +
            '\n' +
            description,
          ok: 'Installieren',
        }))
      )
        return
      const running = os.processes.filter((p) => p.app === id)
      if (
        running.some((p) => p.dirty) &&
        !(await os.ask({
          title: 'Ungespeicherte Änderungen',
          message: 'Beim Versionswechsel werden alle Fenster dieser App geschlossen.',
          ok: 'Verwerfen',
          danger: true,
        }))
      )
        return
      for (const p of running) await os.close(p.pid, true)
      await os.act({ type: 'install', id, hash: version?.hash || 'system' })
      os.notify(name + ' installiert')
    }
    async function uninstall() {
      const action = await os.ask({
        title: name + ' deinstallieren?',
        message: 'Geöffnete Fenster werden beendet. Dokumente bleiben erhalten.',
        choices: [
          ['keep', 'App-Daten behalten'],
          ['clear', 'App-Daten löschen'],
        ],
        danger: true,
        ok: 'Deinstallieren',
      })
      if (action) await os.act({ type: 'remove', id, clear: action === 'clear' })
    }
    return (
      <div key={id} className="card storeitem">
        <div className="row">
          <button className="grow info" onClick={() => select(id)}>
            <AppIcon id={id} release={r} size={54} />
            <div>
              <strong>{name}</strong>
              <small>
                {r?.publisher || 'BrowserOS'} · {manifest?.version || 'System'}
              </small>
            </div>
          </button>
          <button className="primary" onClick={() => (isInstalled === hash ? os.launch(id) : install())}>
            {isInstalled === hash ? 'Öffnen' : isInstalled ? 'Aktualisieren' : 'Installieren'}
          </button>
        </div>
        <p>{description}</p>
        {detail && (
          <>
            <h3>Berechtigungen</h3>
            <p>{manifest?.permissions.join(' · ') || 'Vom Betreiber bereitgestellter Dienst'}</p>
            {id === 'browser' && !s.config.engine && (
              <p>Die WebKit-Engine ist auf diesem Server noch nicht eingerichtet.</p>
            )}
            {id === 'browser' && s.config.engine && (
              <p>
                <a
                  href={s.config.browser + '/engine/THIRD_PARTY_NOTICES.txt'}
                  target="_blank"
                  rel="noreferrer"
                >
                  Lizenzen
                </a>{' '}
                ·{' '}
                <a
                  href="https://github.com/BrowserProject/browser-lite/tree/1f3dd65fb06c4d928b5a1077959c29a02a4bc2e1"
                  target="_blank"
                  rel="noreferrer"
                >
                  Quellcode und Build-Anleitung
                </a>
              </p>
            )}
            {versions.map((r) => (
              <div key={r.hash} className="line">
                Version {r.manifest.version} · {r.hash.slice(0, 14)}{' '}
                <button onClick={() => download(root + 'package/' + r.hash, id + '.bosapp')}>Paket</button>
                {isInstalled && isInstalled !== r.hash && (
                  <button onClick={() => install(r)}>Version auswählen</button>
                )}
              </div>
            ))}
            {r && !s.guest && <button onClick={() => change(r, 'report')}>Problem melden</button>}
          </>
        )}
        {isInstalled && <button onClick={uninstall}>Deinstallieren</button>}
      </div>
    )
  }
  return (
    <div className="split settings store">
      <aside>
        {nav.map(({ title, I }) => (
          <button
            key={title}
            className={page === title ? 'selected' : ''}
            onClick={() => {
              tab(title)
              select('')
            }}
          >
            <I />
            {title}
          </button>
        ))}
      </aside>
      <div className="grow scroll pad">
        <div className="row">
          {detail && (
            <button onClick={() => select('')}>
              <ArrowLeft />
            </button>
          )}
          <h2 className="grow">{detail ? label(s, detail) : page}</h2>
          {!detail && ['Bibliothek', 'Entdecken'].includes(page) && (
            <label className="search">
              <Search />
              <input
                aria-label="Apps suchen"
                placeholder="Apps suchen"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
            </label>
          )}
        </div>
        {detail ? (
          card(detail)
        ) : ['Entdecken', 'Bibliothek'].includes(page) ? (
          <>
            {page === 'Entdecken' && (
              <div className="feature">
                <h2>Browser Lite</h2>
                <p>WebKit für deinen Desktop</p>
                <button onClick={() => select('browser')}>Details ansehen</button>
                <AppIcon id="browser" size={112} />
              </div>
            )}
            {page === 'Bibliothek' && !Object.keys(s.installed).length && <p>Noch keine Apps installiert.</p>}
            {ids
              .filter(
                (k) =>
                  (page === 'Entdecken' || s.installed[k]) &&
                  label(s, k).toLowerCase().includes(q.toLowerCase()),
              )
              .map(card)}
            {Object.keys(s.installed)
              .filter((k) => !ids.includes(k))
              .map((k) => (
                <button key={k} onClick={() => os.act({ type: 'remove', id: k, clear: false })}>
                  {k} · Gesperrte App entfernen
                </button>
              ))}
          </>
        ) : (
          <>
            {page === 'Einreichen' &&
              (s.guest ? (
                <button className="primary" onClick={() => os.logout()}>
                  Zum Einreichen anmelden
                </button>
              ) : (
                <>
                  <p>
                    Jede Version benötigt eine Freigabe. Reiche ein .bosapp-Paket mit Manifest, Einstieg und
                    PNG-Symbol ein.
                  </p>
                  <textarea
                    placeholder="Beschreibung, Änderungen und Link zum Quellcode"
                    maxLength={1600}
                    value={description}
                    onChange={(e) => describe(e.target.value)}
                  />
                  <button
                    className="primary"
                    disabled={description.trim().length < 5}
                    onClick={async () => {
                      const [file] = await chooseFile('.bosapp')
                      if (file) {
                        await api('submit', file, { 'X-Description': encodeURIComponent(description) })
                        describe('')
                        await os.refresh()
                        os.notify('Zur Prüfung eingereicht')
                      }
                    }}
                  >
                    Paket einreichen
                  </button>
                </>
              ))}
            {s.catalog
              .filter((r) => page === 'Prüfung' || r.author === s.id)
              .map((r) => (
                <div className="card" key={r.hash}>
                  <strong>
                    {r.manifest.name} · {r.manifest.version} · {r.status}
                  </strong>
                  <p>
                    {r.publisher} · {r.description}
                  </p>
                  <small>
                    {r.manifest.id} · {r.manifest.permissions.join(', ')}
                  </small>
                  <p>{r.reason}</p>
                  {r.reports.map((t, i) => (
                    <p key={i}>{t}</p>
                  ))}
                  <button onClick={() => download(root + 'package/' + r.hash, r.manifest.id + '.bosapp')}>
                    Paket prüfen
                  </button>
                  {page === 'Prüfung' && r.author !== s.id && (
                    <>
                      {r.status === 'pending' && (
                        <>
                          <button onClick={() => change(r, 'approved')}>Freigeben</button>
                          <button onClick={() => change(r, 'rejected')}>Ablehnen</button>
                        </>
                      )}
                      {r.status === 'approved' && (
                        <button onClick={() => change(r, 'blocked')}>Sperren</button>
                      )}
                    </>
                  )}
                </div>
              ))}
          </>
        )}
      </div>
    </div>
  )
}
