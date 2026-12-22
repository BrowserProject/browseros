import { useEffect, useRef, useState } from 'react'
import { Store as Bag, Library, Upload, ShieldCheck, Search, ArrowLeft } from 'lucide-react'
import { useBack } from '../desktop/back.ts'
import { useOS, AppIcon, chooseFile, label, download, type Props } from '../desktop/model.tsx'
import { api, root } from '../../packages/sync/index.ts'
import type { Release } from '../../packages/contracts/index.ts'
import { plain } from './files.ts'
import { useStrip } from './strip.ts'
const states: Record<Release['status'], string> = {
  pending: 'Wird geprüft',
  approved: 'Freigegeben',
  rejected: 'Abgelehnt',
  blocked: 'Gesperrt',
}
const permissions: Record<string, string> = {
  'storage.private': 'Eigene Daten speichern',
  'files.open': 'Ausgewählte Dateien öffnen',
  'files.save': 'Dateien speichern',
  'notifications.show': 'Benachrichtigungen anzeigen',
  'clipboard.writeText': 'Text in die Zwischenablage kopieren',
  'services.request': 'Freigegebene Dienste lesen',
}
const rights = (list: string[]) => list.map((k) => permissions[k] || k).join(' · ')
export function Store({ p }: Props) {
  const os = useOS(),
    { state: s } = os
  const [page, tab] = useState('Entdecken'),
    [q, search] = useState(''),
    [description, describe] = useState(''),
    [busy, work] = useState(false)
  // The open app belongs to the window, so that links from other places reach it every time
  const detail = p.folder || ''
  const area = useRef<HTMLDivElement>(null),
    side = useStrip<HTMLElement>(page)
  const select = (folder: string) => os.patch(p.pid, { folder: folder || undefined })
  useBack(p.pid, detail ? 1 : 0, () => select(''))
  useEffect(() => {
    area.current!.scrollTop = 0
  }, [detail, page])
  /** One change at a time: a second tap must not install or send twice. */
  async function run(task: () => Promise<unknown>) {
    if (busy) return
    work(true)
    try {
      await task()
    } catch (e) {
      os.notify(plain(e))
    } finally {
      work(false)
    }
  }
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
    if (reason.trim().length < 2)
      return os.notify('Bitte eine Begründung mit mindestens zwei Zeichen angeben.')
    await api('review', { hash: r.hash, status, reason })
    await os.refresh()
    os.notify('Gesendet', true)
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
    async function install(version: Release | undefined = r) {
      if (
        !(await os.ask({
          title: name + ' installieren?',
          message:
            (version?.publisher || 'BrowserOS') +
            ' · ' +
            (rights(version?.manifest.permissions || []) || 'Betreiberintegration') +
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
      os.notify(name + ' installiert', true)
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
          <button
            className="primary"
            // Not `disabled`: that would take the keyboard away from it
            aria-disabled={busy && isInstalled !== hash}
            onClick={() => (isInstalled === hash ? os.launch(id) : busy || run(() => install()))}
          >
            {isInstalled === hash ? 'Öffnen' : isInstalled ? 'Aktualisieren' : 'Installieren'}
          </button>
        </div>
        <p>{description}</p>
        {detail && (
          <>
            <h3>Berechtigungen</h3>
            <p>{rights(manifest?.permissions || []) || 'Vom Betreiber bereitgestellter Dienst'}</p>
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
                  href="https://github.com/BrowserProject/browser-lite/tree/172edb012af90c357481b64ff97a2f57cebf90e6"
                  target="_blank"
                  rel="noreferrer"
                >
                  Quellcode und Build-Anleitung
                </a>
              </p>
            )}
            {versions.map((r) => (
              <div key={r.hash} className="row version">
                Version {r.manifest.version} · {r.hash.slice(0, 14)}
                <button onClick={() => download(root + 'package/' + r.hash, id + '.bosapp')}>Paket</button>
                {isInstalled && isInstalled !== r.hash && (
                  <button disabled={busy} onClick={() => run(() => install(r))}>
                    Version auswählen
                  </button>
                )}
              </div>
            ))}
            {r && !s.guest && (
              <button disabled={busy} onClick={() => run(() => change(r, 'report'))}>
                Problem melden
              </button>
            )}
          </>
        )}
        {isInstalled && (
          <button disabled={busy} onClick={() => run(uninstall)}>
            Deinstallieren
          </button>
        )}
      </div>
    )
  }
  const found = ids.filter(
    (k) =>
      (page === 'Entdecken' || s.installed[k]) && label(s, k).toLowerCase().includes(q.trim().toLowerCase()),
  )
  return (
    <div className="split settings store" data-busy={description.trim() ? '' : undefined}>
      <aside ref={side}>
        {nav.map(({ title, I }) => (
          <button
            key={title}
            className={page === title ? 'selected' : ''}
            aria-current={page === title ? 'page' : undefined}
            onClick={() => {
              tab(title)
              select('')
            }}
          >
            <I />
            <span>{title}</span>
          </button>
        ))}
      </aside>
      <div className="grow scroll pad" ref={area}>
        <div className="row">
          {detail && (
            <button title="Zurück" onClick={() => select('')}>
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
            {found.map(card)}
            {!found.length && q.trim() && <p>Keine Apps gefunden.</p>}
            {Object.keys(s.installed)
              .filter((k) => !ids.includes(k))
              .map((k) => (
                <button
                  key={k}
                  disabled={busy}
                  onClick={() => run(() => os.act({ type: 'remove', id: k, clear: false }))}
                >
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
                    aria-label="Beschreibung"
                    placeholder="Beschreibung, Änderungen und Link zum Quellcode"
                    maxLength={1600}
                    value={description}
                    onChange={(e) => describe(e.target.value)}
                  />
                  <button
                    className="primary"
                    disabled={busy || description.trim().length < 5}
                    onClick={async () => {
                      const [file] = await chooseFile('.bosapp')
                      if (!file) return
                      if (!/\.bosapp$/i.test(file.name)) return os.notify('Das ist kein .bosapp-Paket.')
                      await run(async () => {
                        await api('submit', file, { 'X-Description': encodeURIComponent(description) })
                        describe('')
                        await os.refresh()
                        os.notify('Zur Prüfung eingereicht', true)
                      })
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
                    {r.manifest.name} · {r.manifest.version} · {states[r.status]}
                  </strong>
                  <p>
                    {r.publisher} · {r.description}
                  </p>
                  <small>
                    {r.manifest.id} · {rights(r.manifest.permissions)}
                  </small>
                  <p>{r.reason}</p>
                  {r.reports.map((t, i) => (
                    <p key={i}>{t}</p>
                  ))}
                  <button onClick={() => download(root + 'package/' + r.hash, r.manifest.id + '.bosapp')}>
                    Paket herunterladen
                  </button>
                  {page === 'Prüfung' && r.author !== s.id && (
                    <>
                      {r.status === 'pending' && (
                        <>
                          <button disabled={busy} onClick={() => run(() => change(r, 'approved'))}>
                            Freigeben
                          </button>
                          <button disabled={busy} onClick={() => run(() => change(r, 'rejected'))}>
                            Ablehnen
                          </button>
                        </>
                      )}
                      {r.status === 'approved' && (
                        <button disabled={busy} onClick={() => run(() => change(r, 'blocked'))}>
                          Sperren
                        </button>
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
