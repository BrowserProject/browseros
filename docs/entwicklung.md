# BrowserOS entwickeln

`npm ci` und `npm run dev` starten einen Entwicklungsserver auf <http://localhost:5173>. Er nutzt SQLite, Dateispeicher in `.data/` und lokale Passwörter und belegt vier Ports ab `PORT` (Standard 5173): Desktop, App-Pakete, Browser Lite und privater Browser. Der Befehl baut die Oberfläche einmal, ohne Hot Reload. Nach Änderungen an der Oberfläche `npm run build` ausführen und die Seite neu laden, nach Änderungen am Server neu starten.

Wer Apps freigeben will, startet mit `REVIEWERS=pruefer npm run dev` und legt danach ein Konto mit diesem Namen an. Hängt ein Fenster beim Wiederherstellen, startet <http://localhost:5173/#safe> den Desktop ohne vorherige Fenster.

## Aufbau

| Verzeichnis | Verantwortung |
| --- | --- |
| [apps/desktop](../apps/desktop) | Shell, Fenster und Bedienung |
| [apps/system](../apps/system) | Explorer, Einstellungen, Task-Manager, Store, Editor, Medien, Rechner, Terminal, Aufnahme und ZIP |
| [packages/core](../packages/core), [contracts](../packages/contracts), [files](../packages/files), [sync](../packages/sync) | Fensterzustand, Datenverträge, Dateimodell, Abgleich und Warteschlange |
| [packages/runtime](../packages/runtime), [sdk](../packages/sdk), [ui](../packages/ui) | Isolierte App-Laufzeit, Entwickler-API und Symbole |
| [apps/api](../apps/api), [reviewer](../apps/reviewer) | Anmeldung, Speicher, Katalog, Netzwerkzugriffe und Paketprüfung |
| [apps/browser-lite](../apps/browser-lite), [services/gateway](../services/gateway) | Oberfläche und Anbindung von Browser Lite, Gateway für Tailscale |
| [examples/notes](../examples/notes) | Beispiel-App, die nur das SDK benutzt |
| [infra](../infra), [tools](../tools), [tests](../tests) | Serverkonfiguration, Skripte und Tests |

`npm run bundle` fasst den Server für das Docker-Abbild zu zwei Dateien ohne `node_modules` zusammen. Die Lizenzen der enthaltenen Pakete schreibt der Build nach `apps/desktop/dist/licenses.txt` und `dist/server/licenses.txt`. Der Hintergrund [bloom.webp](../apps/desktop/public/bloom.webp) ist mit einem Bildgenerator entstanden.

## Prüfen

```bash
npm run check
npm test
npm run build
npx playwright install chromium firefox webkit
npm run e2e
(cd services/gateway && go vet ./... && go test ./...)
```

- `npm run e2e` prüft in Chromium, `npx playwright test --browser=firefox` oder `--browser=webkit` in den anderen. Die Tests starten einen eigenen Server auf den Ports 5413 bis 5416, mit `E2E_PORT` ab einem anderen Port. `CHROMIUM_PATH` wählt ein vorhandenes Chromium.
- Ist die Engine installiert, prüft `TEST_LITE=1 npm run e2e` auch Browser Lite mit einer echten Website.
- Die Tests gegen PostgreSQL und S3 laufen nur mit `TEST_DATABASE_URL`, `TEST_BUCKET`, `TEST_S3_ENDPOINT` und AWS-Zugangsdaten. Dafür ausschließlich eine leere Testdatenbank verwenden.
- Die [vollständige Installation mit Keycloak](betrieb.md#probe-auf-dem-eigenen-rechner) lässt sich auf dem eigenen Rechner nachstellen. Die CI macht das für beide Betriebsarten, samt Sicherung und Wiederherstellung.

## Neue Engine für Browser Lite

Das `engine-dist`-Archiv der grünen CI als Release `engine-<Commit>` in browser-lite ablegen, denn Actions-Artefakte laufen nach 14 Tagen ab. Dann in [tools/browser-lite.sh](../tools/browser-lite.sh) Commit, Prüfsumme und Engine-Verzeichnis gemeinsam anpassen, ebenso den Link zum Quellcode im [Betriebsleitfaden](betrieb.md#browser-lite).

## Auslieferung und Live-Abgleich

- Der Build komprimiert die statischen Dateien einmal mit Brotli und gzip. Der Server hält sie im Speicher. Dateien unter `/assets/` tragen einen Hash im Namen und bleiben ein Jahr im Browser-Cache. Die Startseite wird bei jedem Aufruf mit einem ETag geprüft. App-Pakete liegen unter ihrem Hash und werden ebenso gecacht. Eine gesperrte App verschwindet aus dem Katalog und wird dadurch nicht mehr gestartet.
- `/api/v1/state` besteht aus sieben Teilen. Der Client nennt seinen Stand mit `since` und erhält nur geänderte Teile, von der Dateiliste und den App-Daten nur die geänderten Einträge (`delta=1`, die letzten 50 Änderungen). Eine Aktion mit `X-Since` liefert den neuen Stand gleich mit. Ein verdeckter Tab merkt sich nur, dass es etwas Neues gibt, und lädt es, wenn man ihn ansieht.
- Jede ändernde Anfrage nennt in `X-Account-ID` das Konto, das der Tab zeigt. Hat sich in einem anderen Tab jemand anderes angemeldet, antwortet der Server mit 409, und der Tab wechselt zum neuen Konto.
- `/api/v1/events` überträgt nur die Kennung des aktuellen Standes, alle 15 Sekunden auch ohne Änderung. Kommt fünf Sekunden lang nichts an, hält vermutlich ein Proxy den Strom zurück. Dann fragt der Client mit `state?since=…&wait=25`. Diese Anfrage antwortet bei einer Änderung sofort, sonst nach 25 Sekunden. Mit einem Proxy, der den Strom zurückhält, kam eine Änderung im Median nach 8 bis 18 ms auf dem zweiten Gerät an (lokal, Chromium und Firefox, je 20 Änderungen); nur in den ersten fünf Sekunden nach dem Öffnen kann es bis zu fünf Sekunden dauern.

## Lasttest

`tools/load.mjs` meldet Geräte an, hält ihre Ereignisströme offen und mischt Einstellungen, Schreib- und Lesezugriffe. Er braucht eine Entwicklungsinstanz, weil er Konten mit Passwort anlegt.

```bash
TRUST_PROXY=true DATA_DIR=.data/load npm start
node tools/load.mjs http://localhost:5173 200 20 1000
```

Die Werte sind Geräte, Sekunden und mittlere Pause in Millisekunden. Mit Pause 0 zeigt der Test den Durchsatz. Eine fünfte Zahl gibt dem ersten Konto so viele Dateien und führt seine Zeiten getrennt auf; dafür den Server mit einem hohen `RATE_ACCOUNT` starten. Gemessen mit PostgreSQL auf einem mitbenutzten Server, der Desktop auf 4 Kerne und 768 MB begrenzt, ein Lauf je Zeile:

| Last | Aktionen pro Sekunde | Anfragen pro Sekunde | Dauer p50 / p95 | Speicher höchstens |
| --- | --- | --- | --- | --- |
| 200 Geräte, je eine Aktion pro Sekunde | 117 | 298 | 1,1 / 4,8 ms | 268 MB |
| 800 Geräte, je eine Aktion alle zwei Sekunden | 217 | 549 | 1,2 / 5,5 ms | 281 MB |
| 100 Geräte ohne Pause | 732 | 1829 | 56 / 142 ms | 262 MB |

Bei stärkerer fremder Last auf demselben Server lag der Durchsatz ohne Pause zwischen 313 und 642 Aktionen pro Sekunde. Mehr Geräte und längere Läufe sind nicht geprüft.
