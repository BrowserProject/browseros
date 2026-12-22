# BrowserOS betreiben

## Neue Instanz

Eine Installation bedient eine Domain und ein Benutzerverzeichnis. Docker Compose, Node.js 24.10 oder neuer und DNS-Zugriff auf die Domain werden benötigt. In den Beispielen ist `example.org` durch die eigene Domain zu ersetzen. Beide Varianten nutzen dieselbe Software.

1. DNS-Einträge für `os`, `apps`, `login`, `browser` und `browser-private` auf den Server richten. Nur die Ports 80 und 443 nach außen öffnen, 443 auch als UDP für HTTP/3. Die API bleibt unter der Desktop-Origin, das Relay liegt unter der Browser-Origin. Der öffentliche und der private Browser haben eigene Origins.
2. Genau einen der beiden Setup-Befehle auf einer frischen Installation ausführen.

| Ziel | Befehl |
| --- | --- |
| Nur administrativ angelegte Konten | `node tools/setup.mjs self example.org` |
| Registrierung durch Nutzer | `node tools/setup.mjs hosted example.org` |

Das Setup generiert `.env` sowie die Importdateien in `infra/generated/`. Diese Dateien enthalten Geheimnisse und müssen zusammen gesichert werden. Das Setup überschreibt keine bestehende Installation. Keycloak importiert den Realm nur beim ersten Start. Die Registrierung einer bestehenden Instanz lässt sich danach in Keycloak ändern.

```bash
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
```

Caddy bezieht Zertifikate für die konfigurierten Hosts. Der Desktop wartet auf PostgreSQL und den S3-Endpunkt. Keycloak benötigt beim ersten Start ein bis zwei Minuten für die Datenbank und den Realm-Import. `--wait` endet, wenn alle Dienste bereit sind. Prüfpunkte sind `https://os.example.org/health/ready` und `https://login.example.org/realms/browseros/.well-known/openid-configuration`.

3. Am Keycloak-Administrationsbereich unter `https://login.example.org/admin/` mit dem temporären Konto `admin` und `KC_PASSWORD` aus der lokalen Konfiguration anmelden. Einen persönlichen Administrator mit MFA anlegen und das temporäre Konto entfernen. Für Self-Hosting im Realm `browseros` einen Benutzer mit Passwort anlegen. Der Realm fordert die Einrichtung eines zweiten Faktors an.
4. Unter `https://os.example.org` anmelden. Im Hosted-Modus ist die Registrierung in Keycloak verfügbar. Für das Prüferteam die Keycloak-Benutzer-IDs aus dem Realm als kommagetrennte Liste in `REVIEWERS` eintragen. Danach `docker compose up -d desktop` ausführen. Die Änderung gilt auch für offene Sitzungen.
5. Vor einer breiten Freigabe Provider-Konfiguration, Kontowiederherstellung, TLS, verschlüsselte Volumes, Backups, Monitoring, Missbrauchsschutz und die Sicherheit der App-Prüfung auf dem Zielsystem überprüfen. Eine öffentliche Bereitstellung muss vom Betreiber vorgenommen werden.

**Wenn etwas nicht startet.** `docker compose ps` nennt den Dienst, `docker compose logs --tail 50 desktop` den Grund:

| Meldung | Bedeutung |
| --- | --- |
| `required variable … is missing a value` | `.env` fehlt oder ist unvollständig. Auf einer neuen Installation das Setup ausführen, sonst `.env` aus der Sicherung holen. Neue Zugangsdaten passen nicht zu vorhandenen Volumes. |
| `port is already allocated` | Ein anderer Dienst belegt 80 oder 443 (mit `--local` 18080 oder 18443). Die Ports stehen in `HTTP_BIND` und `HTTPS_BIND`. |
| `BrowserOS startet nicht. …` | Der Wert der genannten Einstellung ist falsch. |
| `"event":"waiting"` | Der Desktop erreicht PostgreSQL oder den Objektspeicher nicht und versucht es weiter. `cause` nennt die Ursache, zum Beispiel ein falsches Passwort. |
| `"event":"engine"` | `ENGINE=on`, aber die Dateien von Browser Lite fehlen. |

Im lokalen Entwicklungsmodus sind Prüfer über `REVIEWERS=pruefer npm run dev` konfigurierbar. Hier bezieht sich die Liste auf kleingeschriebene lokale Namen. Danach das Konto mit diesem Namen anlegen. Ein Konto kann eigene Pakete nie selbst freigeben.

## Probe auf dem eigenen Rechner

Mit `--local` ist die Installation nur auf diesem Rechner erreichbar (`127.0.0.1:18080` und `127.0.0.1:18443`) und verwendet Zertifikate einer eigenen Caddy-Zertifizierungsstelle. DNS ist nicht nötig. Sind die Ports belegt, nach dem Setup andere in `HTTP_BIND` und `HTTPS_BIND` eintragen.

```bash
node tools/setup.mjs self test.example --local
docker compose up -d --build --wait
node tools/smoke.mjs
```

Der letzte Befehl legt ein Konto an (`hosted`: über die Registrierung), meldet sich mit zweitem Faktor über Keycloak an, speichert eine Datei und liest sie zurück. `node tools/smoke.mjs read` liest dieselbe Datei später erneut, zum Beispiel nach einer Wiederherstellung. Die CI führt das für beide Betriebsarten aus.

Um die Probe im Browser zu öffnen, müssen die Adressen ohne Portnummer stimmen: `HTTPS_BIND='127.0.0.1:443'` eintragen, `os`, `apps`, `login`, `browser` und `browser-private` jeweils mit `.test.example` in der Hosts-Datei auf `127.0.0.1` legen und das Zertifikat von Caddy im Browser zulassen. `docker compose down -v` entfernt die Probe mit allen Daten.

## Laufender Betrieb

**Einstellungen** stehen in `.env` und gelten nach `docker compose up -d`.

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `QUOTA_MB` | 512 | Speicher pro Konto einschließlich früherer Versionen |
| `SESSION_IDLE_HOURS` | 72 | Eine Sitzung endet nach dieser Zeit ohne Nutzung |
| `SESSION_MAX_HOURS` | 168 | Spätestens dann ist eine neue Anmeldung nötig |
| `STORAGE_GB` | 32 | Obergrenze des Objektspeichers |
| `REVIEWERS` | leer | Prüfer, gilt sofort nach dem Neustart auch für offene Sitzungen |
| `RATE_ADDRESS` | 1200 | Anfragen pro Minute und Adresse |
| `RATE_ACCOUNT` | 600 | Anfragen pro Minute und Konto |
| `IPV6` | false | `true` gibt dem öffentlichen Docker-Netz IPv6, siehe unten |
| `LOG_LEVEL` | info | `debug`, `info`, `warn`, `error` oder `silent` |

**Sitzungen und Keycloak.** Ein in Keycloak gesperrtes Konto kann sich nicht neu anmelden. Eine offene BrowserOS-Sitzung läuft bis zu ihrem Ende weiter. Sofort beendet wird sie mit der BrowserOS-ID aus Einstellungen → Konto:

```bash
docker compose exec db psql -U browseros -c "DELETE FROM records WHERE kind='session' AND k LIKE 'BROWSEROS-ID.%'"
```

**Zustand.** `/health` antwortet, solange der Prozess läuft. `/health/ready` meldet 503, wenn PostgreSQL oder der Objektspeicher nicht antworten oder der Server gerade beendet wird. Ein Ausfall der beiden beendet den Desktop nicht, er arbeitet danach von selbst weiter. Beim Beenden schließt er offene Ereignisströme und wartet bis zu zehn Sekunden auf laufende Anfragen.

**Neustart des Servers.** Nach einem Neustart des Rechners startet Docker alle Dienste gleichzeitig. Der Desktop wartet auf PostgreSQL und den Objektspeicher. In zwei Versuchen mit hart beendeten Containern war er nach 3 und 8 Sekunden wieder erreichbar, die Anmeldung über Keycloak nach etwa 30. Wer einen Dienst mit `docker compose stop` angehalten hat, muss ihn selbst wieder starten.

**Voller Datenträger.** Ist der Platz für den Objektspeicher oder `STORAGE_GB` erschöpft, lassen sich Dateien weiter lesen, Einstellungen ändern und Dateien löschen. Neue Inhalte lehnt der Server mit 503 ab, der Browser merkt sie vor und sendet sie später. `/health/ready` meldet das nicht. Im Protokoll steht `"event":"request"` mit `"status":503` und `InternalError`. Sobald wieder Platz ist, nimmt SeaweedFS von selbst neue Dateien an, im Versuch nach 25 Sekunden. Den freien Platz deshalb überwachen, auch für PostgreSQL.

**Protokolle.** Der Desktop schreibt eine JSON-Zeile je Fehler, langsamer Anfrage (über drei Sekunden) und Bereinigung. Namen, IP-Adressen, Dateinamen und Cookies stehen nicht darin. Docker behält je Dienst höchstens drei Dateien zu 10 MB.

**Aufräumen.** Alle zehn Minuten entfernt der Desktop abgelaufene Sitzungen, Anmeldevorgänge und Gastkonten. Einmal am Tag, zuerst 30 Minuten nach dem Start, entfernt er Reste gelöschter Konten und löscht er Objekte, auf die kein Konto und kein Paket mehr verweist und die älter als 24 Stunden sind. Das gilt damit auch für Dateien gelöschter Konten. Wegen dieser Bereinigung darf nur ein Desktop-Prozess denselben Bucket verwenden.

**Grenzen für Anfragen.** 1200 API-Anfragen pro Minute und Adresse (IPv6: pro /64-Netz) und 600 pro Konto. Statische Dateien zählen nicht. Wer viele Daten bewegt, verbraucht mehr: je 128 KB Daten eines Kontos oder 2 MB Dateiinhalt zählen wie eine weitere Anfrage, eine Aktion auf 500 Dateien wie rund 20. Ein Konto kann am Tag 50.000 Dateien schreiben und je Stunde 20 Apps melden, und es hat höchstens 50 Sitzungen; die älteste endet zuerst. Eine abgelehnte Anfrage nennt in `Retry-After` die Sekunden bis zum nächsten Zeitfenster, der Desktop wartet so lange und macht dann weiter.

Inhalte von Anfragen belegen zusammen höchstens 64 MB Arbeitsspeicher, weitere warten. 16 MB davon sind für Anfragen bis 1 MB reserviert. Ein Konto bekommt höchstens 32 MB für große und 8 MB für kleine. Warten andere länger als zehn Sekunden, dann beendet der Server die jeweils langsamste Übertragung, wenn sie im Mittel unter 64 KB pro Sekunde liegt. Je länger gewartet wird, desto höher liegt diese Grenze: nach 40 Sekunden bei 256 KB. Der Browser sendet die Datei später erneut. Ein Proxy davor muss `Content-Length` durchreichen.

**IPv6.** Das Docker-Netz hat ab Werk nur IPv4. Wer den Server über IPv6 erreicht, erscheint dann mit der Adresse des Docker-Netzes, und alle diese Besucher teilen sich die Grenzen pro Adresse. Wer AAAA-Einträge setzt, sollte deshalb `IPV6=true` eintragen und den Stack mit `docker compose down` und `docker compose up -d` neu starten. Das braucht Docker 27 oder neuer. Danach von außen über IPv6 prüfen: Auf einem Rechner, dessen Routen den Bereich `fd00::/8` woanders hin leiten (zum Beispiel in ein Tailnet), kommen Antworten sonst nicht an.

**Speicherbedarf.** Die Obergrenzen in `compose.yaml` ergeben zusammen gut 4 GB. Ohne Last belegte ein frischer Stack rund 1 GB, davon über 800 MB Keycloak.

**Abbilder** sind mit Version und Prüfsumme festgelegt. `.github/dependabot.yml` schlägt neue vor. Vor einem Wechsel von PostgreSQL auf eine neue Hauptversion ist eine eigene Migration nötig.

## Auslieferung und Live-Abgleich

- Der Build komprimiert die statischen Dateien einmal mit Brotli und gzip. Der Server hält sie im Speicher. Dateien unter `/assets/` tragen einen Hash im Namen und bleiben ein Jahr im Browser-Cache. Die Startseite wird bei jedem Aufruf mit einem ETag geprüft. App-Pakete liegen unter ihrem Hash und werden ebenso gecacht. Eine gesperrte App verschwindet aus dem Katalog und wird dadurch nicht mehr gestartet.
- `/api/v1/state` besteht aus sieben Teilen. Der Client nennt seinen Stand mit `since` und erhält nur geänderte Teile, von der Dateiliste und den App-Daten nur die geänderten Einträge (`delta=1`, die letzten 50 Änderungen). Eine Aktion mit `X-Since` liefert den neuen Stand gleich mit. Ein verdeckter Tab merkt sich nur, dass es etwas Neues gibt, und lädt es, wenn man ihn ansieht.
- Jede ändernde Anfrage nennt in `X-Account-ID` das Konto, das der Tab zeigt. Hat sich in einem anderen Tab jemand anderes angemeldet, antwortet der Server mit 409, und der Tab wechselt zum neuen Konto.
- `/api/v1/events` überträgt nur die Kennung des aktuellen Standes, alle 15 Sekunden auch ohne Änderung. Kommt fünf Sekunden lang nichts an, hält vermutlich ein Proxy den Strom zurück. Dann fragt der Client mit `state?since=…&wait=25`. Diese Anfrage antwortet bei einer Änderung sofort, sonst nach 25 Sekunden. Mit einem Proxy, der den Strom zurückhält, kam eine Änderung im Median nach 8 bis 18 ms auf dem zweiten Gerät an (lokal, Chromium und Firefox, je 20 Änderungen); nur in den ersten fünf Sekunden nach dem Öffnen kann es bis zu fünf Sekunden dauern.
- Ein Proxy vor Caddy darf `/api/v1/events` nicht puffern und muss Anfragen mindestens 30 Sekunden offen halten.

## Browser Lite

Die Engine ist ein optionales, extern gebautes Artefakt. Das [Installationsskript](../tools/browser-lite.sh) verbindet eine feste Browser-Lite-Revision mit dem zugehörigen, per SHA-256 geprüften `engine-dist`-Archiv. Es benötigt Bash, curl, tar, unzip, npm und für den erstmaligen Abruf eine Anmeldung bei GitHub CLI mit Zugriff auf das Actions-Artefakt. Der Download ist umfangreich.

```bash
npm run browser-lite
```

Bei einem lokalen Checkout kann `LITE_REPO=../browser-lite` gesetzt werden. Ein bereits heruntergeladenes Archiv in `.vendor/dist.zip` wird verwendet, sofern die Prüfsumme stimmt. GitHub-Artefakte laufen ab. Für dauerhafte Installationen das geprüfte Archiv und die zugehörigen Quellen sichern. Bei einem Versionswechsel Commit, Artefakt-ID, Digest und Engine-Verzeichnis gemeinsam anpassen. Der [Quellcode mit Bauanleitung](https://github.com/BrowserProject/browser-lite/tree/172edb012af90c357481b64ff97a2f57cebf90e6) und die ausgelieferten Hinweise unter `/engine/THIRD_PARTY_NOTICES.txt` gehören zur Integration.

Lokal erkennt der Server die Engine beim Neustart. Im Compose-Betrieb `ENGINE=on` setzen und `docker compose up -d --force-recreate desktop` ausführen. Browser Lite im App Store installieren. Cookies, Websitedaten, Verlauf und offene Tabs bleiben im Browser des Geräts, getrennt nach Konto, und werden bei der Abmeldung gelöscht. Lesezeichen werden im BrowserOS-Konto gespeichert. Die WebKit-Dateien liegen auf derselben Origin wie das jeweilige Browserfenster. Für das öffentliche Relay werden kurzlebige Einmaltickets benötigt. Das externe Wisp-Relay beschränkt Zieladressen und Ports. Für private Verbindungen ist ein getrenntes Gateway zuständig.

Damit Browser Lite schnell startet, arbeitet der Desktop vor: Er lädt die Engine im Hintergrund und lässt sie in Chrome, Edge und verwandten Browsern einmal je Engine- und Browserversion etwa eine halbe Minute lang auf einer eigenen Seite laufen, damit der Browser ihren übersetzten Code behält. Das Aufwärmen geschieht nur auf einem sichtbaren, unbenutzten Desktop mit mindestens 8 GB Speicher und 6 Prozessorkernen, nicht im Akkubetrieb und nicht bei aktivierter Datensparfunktion. Nach dem Schließen des letzten Browserfensters bleibt die Engine bis zu fünf Minuten bereit, auf Geräten mit weniger als 8 GB eine Minute, auf Telefonen und unter 4 GB gar nicht. So lange gelten auch Sitzungscookies weiter. Gleichzeitig laufen je Desktop-Tab höchstens vier Browserfenster, in Safari und auf Geräten mit weniger als 8 GB Speicher zwei, auf Telefonen und unter 4 GB eines. Weitere Seiten öffnen sich in Tabs innerhalb des Browserfensters. Browser ohne `Element.moveBefore` können eine laufende Engine nicht weitergeben und starten sie für jedes Fenster neu.

Die Daten eines Kontos kann immer nur eine Engine schreiben. Ein zweites Browserfenster, auch in einem anderen Tab des Desktops, läuft deshalb ohne gespeicherte Anmeldungen und weist darauf hin.

| Variable | Bedeutung | Standard |
| --- | --- | --- |
| `RELAY_BLOCK` | Weitere Adressen und Netze, die das Relay nicht erreichen darf, mit Kommas getrennt, zum Beispiel `203.0.113.7,2001:db8::/64` | leer |
| `RELAY_MB` | Datenmenge je Konto und Stunde in MB. Danach bremst das Relay auf die durchschnittliche Geschwindigkeit, statt Übertragungen abzubrechen. Der Standard reicht für dauerhaft gut 9 Mbit/s. | 4096 |

Das Relay erreicht nur öffentliche Adressen. Die eigenen sind auch öffentlich, dahinter können aber Dienste liegen, die nur eine Firewall davor schützt. Deshalb sind die Adressen gesperrt, auf die `os`, `apps`, `login`, `browser` und `browser-private` zeigen; das Relay fragt sie jede Minute neu ab. Alle weiteren öffentlichen Adressen des Servers und seines Netzes gehören in `RELAY_BLOCK`, ebenso die echte Adresse, wenn ein CDN davor steht. In diesem Fall sind die Adressen des CDN gesperrt, und andere Websites auf genau diesen Adressen lassen sich in Browser Lite nicht öffnen.

Jede Verbindung zum Relay endet spätestens fünf Sekunden nach der Sitzung. Ein Proxy vor dem Server muss WebSockets durchlassen und darf Verbindungen frühestens nach 60 Sekunden ohne Daten trennen. Den Header `Origin-Agent-Cluster` der Browser-Origin nicht entfernen: Ohne ihn teilen sich Desktop und Browserfenster einen Prozess und blockieren einander.

## Private Dienste mit Tailscale

Der Betreiber stellt einen tsnet-Knoten für ein Tailnet bereit. Über Tailscale Grants den Knoten auf die benötigten Ziele und Ports begrenzen. Einen geeigneten Auth-Key über `TS_AUTHKEY` lokal konfigurieren und nach der Registrierung entfernen. Der Knoten behält seine Identität im Compose-Volume `tailnet`.

Im Feld `SERVICES` erwartet der Server ein JSON-Array. Die BrowserOS-ID steht in Einstellungen → Konto. Sie unterscheidet sich von der Keycloak-ID für Prüfer. Nur ausdrücklich aufgeführte BrowserOS-IDs erhalten Zugriff.

```dotenv
SERVICES='[{"name":"Wiki","url":"https://wiki.example.ts.net/","users":["BROWSEROS-ID"],"apps":["org.example.reader"]}]'
```

```bash
docker compose --profile private up -d --build
```

Browser Lite und Private Dienste installieren. Den Dienst auswählen und die Freigabe bestätigen. Das private Browserfenster kann den konfigurierten Host und Port erreichen, einschließlich weiterer Pfade auf diesem Host. Zusätzliche Hosts für Logins oder Assets sind gesperrt. Andere Apps benötigen eine ausdrückliche Zulassung in `apps`, das Recht `services.request` und eine Bestätigung pro Abruf. Sie erhalten nur den fest konfigurierten GET-Endpunkt mit höchstens 1 MiB Antwort. Der Knoten repräsentiert den Server im Tailnet. Der Dienst stellt kein VPN für den physischen Rechner bereit.

## Sicherung und Wiederherstellung

Die Skripte verwenden Node.js und Docker Compose. Sie sind für denselben PostgreSQL-Major-Release und dieselbe Verzeichnisstruktur ausgelegt. Ausreichend freien Platz für Kopien beider Daten-Volumes bereitstellen. Der Backup-Schlüssel ist eine separate Datei mit mindestens 24 zufälligen Bytes. Ihn außerhalb des Repositorys an einem anderen sicheren Ort verwahren. Die folgende Schlüsselgenerierung nur einmal mit einem bisher ungenutzten Dateinamen ausführen.

```bash
umask 077
export BACKUP_KEY_FILE="$HOME/browseros-backup.key"
test -e "$BACKUP_KEY_FILE" || openssl rand 48 > "$BACKUP_KEY_FILE"
bash tools/backup.sh "$HOME/browseros-$(date +%F).bos"
```

Die Sicherung stoppt die beteiligten Dienste kontrolliert, archiviert PostgreSQL, Objektspeicher, Realm-Import und Konfiguration, startet die Dienste wieder, verschlüsselt das Archiv mit AES-256-GCM und liest es am Ziel zur Probe. Bis dahin endet sein Name auf `.part`. Eine fast leere Installation war dabei gut 30 Sekunden nicht erreichbar, der größte Teil davon für das Beenden der Dienste. Die unverschlüsselten Kopien der Volumes liegen so lange in `TMPDIR`. Endet das Skript hart, zum Beispiel durch einen Stromausfall, bleiben die Dienste angehalten, auch nach einem Neustart des Rechners. Dann `docker compose up -d` ausführen. Der Betreiber plant das Wartungsfenster und den externen Transfer. Caddy-Zertifikate, die optionale Engine und die tsnet-Knotenidentität liegen außerhalb des Archivs. Für den Wiederanlauf werden Zertifikate neu bezogen und das Gateway bei Bedarf neu registriert.

Auf einem frischen Ziel mit leeren Volumes zuerst die passende Codeversion bereitstellen. Kein neues Setup ausführen. Das Archiv enthält Zugangsdaten der gesicherten Instanz. Vor einem Testlauf mit einer Kopie öffentlichen DNS und ausgehende Verbindungen entsprechend isolieren.

```bash
export BACKUP_KEY_FILE="$HOME/browseros-backup.key"
bash tools/restore.sh "$HOME/browseros-DATUM.bos"
docker compose up -d --build
```

Die Wiederherstellung prüft die Integrität vor dem Entpacken und legt die Konfiguration erst ab, wenn beide Volumes gefüllt sind. Bricht sie ab, leert sie die Volumes wieder. War auch das nicht möglich, nennt der nächste Versuch die Volumes, die vorher zu entfernen sind. Danach Anmeldung, Konten, Dateiinhalt, Store-Versionen und Berechtigungen prüfen. Offene Browserfenster übernehmen den Stand der Sicherung von selbst. Eine Datei, die ein Browser noch vorgemerkt hat, wird danach gesendet.

**Update von einer Version, die jedes Konto in einem einzigen Datensatz hielt.** Der erste Start teilt die Konten in einzelne Datensätze auf, jedes Konto in einer eigenen Transaktion. Nach einer Unterbrechung macht der nächste Start weiter. Im Protokoll steht danach `migrated` mit der Zahl der Konten. Ältere Sicherungen lassen sich weiter zurückspielen, sie werden beim ersten Start genauso umgestellt. Die frühere Programmversion kann umgestellte Daten nicht lesen: Der Rückweg führt nur über die Sicherung von vor dem Update.

### Update

Vor einem Update ein Backup erstellen, Änderungen in einer Testinstanz prüfen und die bisherige Codeversion für den Rückweg behalten. Dann den neuen Code bereitstellen und ausführen:

```bash
docker compose build
docker compose up -d --wait
```

Der getrennte Bau verkürzt die Unterbrechung auf den Austausch des Containers, in zwei Versuchen zweieinhalb und dreieinhalb Sekunden. Offene Desktops zeigen in dieser Zeit „Server nicht erreichbar“, verbinden sich nach wenigen Sekunden selbst und behalten Fenster und ungespeicherten Text. Neuen Code der Oberfläche bekommt ein offener Tab erst beim Neuladen. Er meldet deshalb „BrowserOS wurde aktualisiert“ und lädt sich selbst neu, sobald er verdeckt ist, der Server antwortet und nichts läuft oder offen ist, das dabei verloren ginge: Hochladen, Packen und Entpacken, ungespeicherter Text, Store-Apps, Browserfenster, Aufnahmen und Terminal.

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

## Grenzen dieser Version

- Der Stand ist für eine einzelne Instanz konzipiert. Benachrichtigungen, Katalog-Cache, Limits und Bereinigung setzen genau einen Desktop-Prozess voraus. Fällt er aus, startet Docker ihn neu. Eine unterbrechungsfreie Aktualisierung gibt es nicht.
- Jede Datei, die Daten jeder App und der Rest eines Kontos (Einstellungen, installierte Apps) sind eigene Datensätze. Eine Änderung schreibt nur, was sie betrifft. Änderungen desselben Kontos laufen nacheinander. Zuletzt benutzte Konten hält der Server im Arbeitsspeicher. Höchstens 5000 Dateien und Ordner, 100 Ordner ineinander (tiefere von früher bleiben benutzbar), 5 MB App-Daten und 400 KB Einstellungen pro Konto. Nach einem Neustart des Servers oder einer langen Pause überträgt er einem Gerät die ganze Dateiliste, falls sie sich geändert hat.
- Die Standardquote beträgt 512 MiB pro Konto. Einzeldateien sind auf 16 MiB begrenzt. Zehn frühere Versionen werden aufbewahrt und zählen zur Quote. ZIP-Archive unterstützen bis zu 100 Dateien auf einer Ebene. Fehlgeschlagene Dateiübertragungen merkt der Browser vor. Andere Änderungen gehen ohne Verbindung verloren. Lehnt der Server eine vorgemerkte Datei endgültig ab, bleibt sie im Browser, bis der Nutzer sie herunterlädt oder verwirft. Eine Wiederholung erkennt der Server eine Woche lang, danach kann eine doppelte Datei oder Konfliktkopie entstehen. Ein Offline-Start ist nicht implementiert.
- Der Server verarbeitet Dateiinhalt im Klartext. Ende-zu-Ende-Verschlüsselung fehlt. Die Kontolöschung entfernt Kontodaten und Sitzungen sofort, Dateiinhalte mit der nächsten Bereinigung nach frühestens 24 Stunden. SeaweedFS gibt den Platz beim eigenen Aufräumen frei. Das Identitätskonto, veröffentlichte Pakete und Backups unterliegen der getrennten Verwaltung des Betreibers.
- Eine Sperre oder Abmeldung in Keycloak beendet offene BrowserOS-Sitzungen nicht von selbst (siehe Laufender Betrieb).
- Sichert jemand dieselbe Datei ohne Verbindung in zwei Tabs, kommen beide Fassungen an, die zweite als Konfliktkopie. Eine vorgemerkte Datei, die immer wieder scheitert, hält die anderen nicht auf.
- Die Sicherung ist nicht im laufenden Betrieb möglich und wird nicht automatisch geplant oder ausgelagert. Einen Umzug auf mehrere Server oder eine Punkt-in-Zeit-Wiederherstellung gibt es nicht. Überwachung und Benachrichtigung bei Ausfällen richtet der Betreiber ein.
- Der Store nutzt eine serverinterne HMAC-Prüfung, einen eingeschränkten Node-Prüfprozess mit Zeit-, Speicher- und Größengrenzen, ein isoliertes iframe und manuelle Freigabe. Die Paketprüfung ist kein Malware-Scan. Vor öffentlichem Fremdcode-Betrieb fehlen eine separat abgeschottete Prüfstation, automatisierte Malware-Analyse, Schlüsselrotation, unabhängige Sicherheitsprüfung und ein erprobter Migrationspfad für App-Daten.
- Desktop-Prozesse sind logische Instanzen. Es gibt keine Garantien für CPU- und Speicherisolation, Host-Tastenkürzel oder die Ausführung nativer Windows-Programme. Die Oberfläche ist deutsch. Sprachoptionen betreffen Datum und Uhrzeit. Arbeitsbereiche speichern Layout und Dokument-IDs. Ungespeicherter Text gehört nicht zum Konto. Er bleibt unverschlüsselt in dem Browser, in dem er geschrieben wurde, bis er gespeichert oder verworfen wird, höchstens 30 Tage, auch nach dem Ablauf der Sitzung. Abmelden löscht ihn. Auf gemeinsam benutzten Rechnern sollten sich Nutzer deshalb abmelden, statt nur das Fenster zu schließen. Laufende Verbindungen gehören nicht zum gespeicherten Zustand.
- Browser Lite führt Webseiten in einer WebKit-Engine aus WebAssembly aus und erreicht nicht das Tempo des Host-Browsers. Auf einem Desktop mit warmer Engine dauerte es im Median über zwölf Websites bis zum ersten Bild rund 1,6-mal und bis zum Ende des Ladens rund 2,1-mal so lang. Rechenintensive Skripte laufen etwa zehnmal langsamer. Auf iPhone und iPad ist der Skript-Compiler der Engine abgeschaltet, weil er dort Abstürze auslöst.
- Auf dem iPhone kann Browser Lite nach mehreren Starts im selben Safari-Tab zu wenig Speicher melden. Ein neuer Tab behebt das. Sehr tief verschachtelte Seiten können die Engine dort beenden. Sie startet einmal von selbst neu.
- Mindestens nötig sind Safari 16, Chrome oder Edge 110 oder Firefox 121. Browser Lite braucht Safari ab Version 17. Ältere Browser erhalten beim Start einen Hinweis.
- Geprüft sind beide Betriebsarten mit lokaler Zertifizierungsstelle, die Oberfläche in Chromium, Firefox und WebKit sowie das Gateway ohne echtes Tailnet. Echte Tailnet-Ziele, Zertifikate und Registrierung unter öffentlichem DNS und externe Backup-Zeitpläne sind offen.
