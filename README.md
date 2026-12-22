# BrowserOS

BrowserOS ist ein deutschsprachiger Desktop im Browser. Die Anwendung verbindet Fenster, Benutzerkonten, Dateien, Arbeitsbereiche und einen App Store mit einer eigenen Paket- und Laufzeitumgebung. Sie läuft lokal oder als selbst betriebener Dienst mit offener oder geschlossener Registrierung.

**Stand** · Funktionsfähige Vorabversion für Entwicklung und kontrollierte Tests. Für die öffentliche Freigabe gelten die [offenen Punkte im Betriebsleitfaden](docs/betrieb.md#grenzen-dieser-version).

![BrowserOS mit geöffnetem Explorer](docs/desktop.webp)

## Lokal ausprobieren

Node.js ab 24.10 und npm im Repository-Stamm verwenden.

```bash
npm ci
npm run dev
```

[Desktop öffnen](http://localhost:5173). Der Startbefehl baut und komprimiert die Anwendung und startet den Server ohne Hot Reload. Änderungen am Frontend mit `npm run build` neu bauen und die Seite aktualisieren. Änderungen am Server erfordern einen Neustart.

- Die erste lokale Sitzung öffnet den Gastdesktop. Über Start → Ein- oder abmelden → Anmelden oder Konto erstellen gelangt man zur Registrierung. Das Verlassen eines Gastkontos löscht dessen Kontodaten.
- Für eine dauerhafte Sitzung mit zwei Geräten ein Konto anlegen und dasselbe Konto in einem zweiten Browserprofil anmelden. Lokale Daten bleiben in `.data/`. Der Entwicklungsmodus nutzt SQLite, Dateispeicher und lokale Passwörter. Er ist für den eigenen Rechner vorgesehen.
- Browser Lite benötigt die separat geladene Engine. [Einrichtung und Abhängigkeiten](docs/betrieb.md#browser-lite).
- Der Explorer öffnet Dokumente per Doppelklick. „Öffnen mit“ und frühere Versionen sind im Kontextmenü verfügbar. Die Tastenkürzel Strg + Leertaste, Alt + Q und Alt + D öffnen Suche, Fensterübersicht und Desktop, soweit der Hostbrowser sie durchreicht.
- Auf Telefonen und Tablets schließt die Zurück-Geste Menü, Dialog oder Leiste, geht dann in der vorderen App zurück und minimiert ihr Fenster. Auf dem leeren Desktop verlässt sie BrowserOS erst beim zweiten Mal.
- Bei Problemen mit der Fensterwiederherstellung startet [der abgesicherte Desktop](http://localhost:5173/#safe) ohne vorherige Fenster.

## Betriebsarten

| Modus | Zugang | Datenhaltung |
| --- | --- | --- |
| `dev` | Lokaler Gast und Entwicklungskonten | SQLite und lokale Dateien |
| `self` | Administrator legt die Benutzer in Keycloak an | PostgreSQL, SeaweedFS, Keycloak und Caddy |
| `hosted` | Öffentliche Registrierung im eigenen Keycloak-Realm | Derselbe Stack mit getrennten Benutzerkonten |

Die beiden Servervarianten lassen sich mit Docker Compose installieren. Der [Betriebsleitfaden](docs/betrieb.md) beschreibt DNS, Ersteinrichtung, Backup, Wiederherstellung und Tailscale. Die gehostete Variante ist ein Betriebsmodus für eine selbst bereitgestellte Instanz.

## Der erste durchgängige Test

1. Auf Gerät A anmelden und die App Notizen installieren. Für einen vollständigen Einreichungstest zuerst ein eigenes Paket mit neuer App-ID hochladen und durch ein zweites Konto freigeben.
2. Im Editor eine Datei speichern, im Explorer über „Öffnen mit“ an die Store-App freigeben, bearbeiten und speichern.
3. Auf Gerät B anmelden. Dokument, installierte App und Hintergrundbild erscheinen dort. Die Freigabe zum Lesen eines Dokuments wird erneut abgefragt.
4. Die gleiche Revision auf beiden Geräten ändern. Die zweite Fassung landet als Konfliktkopie unter Dokumente.
5. Die App im Task-Manager beenden. Das Dokument bleibt erhalten. Das Fenster und seine freigegebenen Dateihandles verschwinden.

## Entwicklung

| Verzeichnis | Verantwortung |
| --- | --- |
| [apps/desktop](apps/desktop) | Shell, React-Komponenten, Fenster und Benutzerinteraktionen |
| [apps/system](apps/system) | Explorer, Einstellungen, Task-Manager, Store, Editor, Medien, Rechner, Terminal, Aufnahme und ZIP |
| [packages/core](packages/core), [contracts](packages/contracts), [files](packages/files), [sync](packages/sync) | Fensterzustand, Datenverträge, Dateimodell, Synchronisierung und Warteschlange |
| [packages/runtime](packages/runtime), [sdk](packages/sdk), [ui](packages/ui) | Isolierte App-Laufzeit, Entwickler-API und Symbolbibliothek |
| [apps/api](apps/api), [reviewer](apps/reviewer) | Authentifizierung, Speicher, Katalog, Paketprüfung und Netzwerkzugriffe |
| [apps/browser-lite](apps/browser-lite), [services/gateway](services/gateway) | WebKit-Adapter, Relay und privates tsnet-Gateway |
| [tests](tests), [infra](infra) | Automatisierte Tests und Serverkonfiguration |

```bash
npm run check
npm test
npm run build
npx playwright install chromium
npm run e2e
(cd services/gateway && go vet ./... && go test ./...)
```

`npx playwright test --browser=firefox` prüft die Oberfläche in Firefox (vorher `npx playwright install firefox`), `npx playwright test --browser=webkit` in WebKit. Mit `TEST_LITE=1 npm run e2e` wird bei installierter Engine auch eine echte externe Seite geladen. Über `CHROMIUM_PATH` lässt sich ein vorhandenes Chromium auswählen. Die Playwright-Tests starten einen isolierten Entwicklungsserver auf Ports 5413 bis 5416, mit `E2E_PORT` ab einem anderen Port. Für die optionalen PostgreSQL- und S3-Integrationstests ausschließlich eine leere Testdatenbank und Testressourcen über `TEST_DATABASE_URL`, `TEST_BUCKET`, `TEST_S3_ENDPOINT` und AWS-Zugangsdaten konfigurieren. `npm run bundle` fasst den Server für das Docker-Abbild zu zwei Dateien ohne `node_modules` zusammen. Die Lizenzen der enthaltenen Pakete und Schriften schreibt der Build nach `apps/desktop/dist/licenses.txt` (Einstellungen → System → Lizenzen), für den Server nach `dist/server/licenses.txt`. [Lasttest](docs/betrieb.md#lasttest) und [vollständige Installation auf dem eigenen Rechner](docs/betrieb.md#probe-auf-dem-eigenen-rechner) stehen im Betriebsleitfaden.

[App-Spezifikation](docs/apps.md) · [Beispiel-App](examples/notes) · [JSON-Schema](docs/spec/app-manifest.v1.schema.json) · [Ursprünglicher Umsetzungsplan](docs/plan.md) · [Hintergrundbild](docs/wallpaper.md)
