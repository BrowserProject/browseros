# BrowserOS betreiben

## Neue Instanz

Eine Installation bedient eine Domain und ein Benutzerverzeichnis. Docker Compose, Node.js 24.10 oder neuer und DNS-Zugriff auf die Domain werden benötigt. In den Beispielen ist `example.org` durch die eigene Domain zu ersetzen. Beide Varianten nutzen dieselbe Software.

1. DNS-Einträge für `os`, `apps`, `login`, `browser` und `browser-private` auf den Server richten. Nur die Ports 80 und 443 nach außen öffnen. Die API bleibt unter der Desktop-Origin, das Relay liegt unter der Browser-Origin. Der öffentliche und der private Browser haben eigene Origins.
2. Genau einen der beiden Setup-Befehle auf einer frischen Installation ausführen.

| Ziel | Befehl |
| --- | --- |
| Nur administrativ angelegte Konten | `node tools/setup.mjs self example.org` |
| Registrierung durch Nutzer | `node tools/setup.mjs hosted example.org` |

Das Setup generiert `.env` sowie die Importdateien in `infra/generated/`. Diese Dateien enthalten Geheimnisse und müssen zusammen gesichert werden. Das Setup überschreibt keine bestehende Installation. Keycloak importiert den Realm nur beim ersten Start. Die Registrierung einer bestehenden Instanz lässt sich danach in Keycloak ändern.

```bash
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

Caddy bezieht Zertifikate für die konfigurierten Hosts. Der Desktop wartet auf PostgreSQL und den S3-Endpunkt. Keycloak benötigt beim ersten Start Zeit für den Realm-Import. Prüfpunkte sind `https://os.example.org/health` und `https://login.example.org/realms/browseros/.well-known/openid-configuration`.

3. Am Keycloak-Administrationsbereich unter `https://login.example.org/admin/` mit dem temporären Konto `admin` und `KC_PASSWORD` aus der lokalen Konfiguration anmelden. Einen persönlichen Administrator mit MFA anlegen und das temporäre Konto entfernen. Für Self-Hosting im Realm `browseros` einen Benutzer mit Passwort anlegen. Der Realm fordert die Einrichtung eines zweiten Faktors an.
4. Unter `https://os.example.org` anmelden. Im Hosted-Modus ist die Registrierung in Keycloak verfügbar. Für das Prüferteam die Keycloak-Benutzer-IDs aus dem Realm als kommagetrennte Liste in `REVIEWERS` eintragen. `docker compose up -d desktop` ausführen und die betroffenen Benutzer erneut anmelden lassen. Beim Entfernen eines Prüfers auch bestehende Sitzungen widerrufen.
5. Vor einer breiten Freigabe Provider-Konfiguration, Kontowiederherstellung, TLS, verschlüsselte Volumes, Backups, Monitoring, Missbrauchsschutz und die Sicherheit der App-Prüfung auf dem Zielsystem überprüfen. Eine öffentliche Bereitstellung muss vom Betreiber vorgenommen werden.

Im lokalen Entwicklungsmodus sind Prüfer über `REVIEWERS=pruefer npm run dev` konfigurierbar. Hier bezieht sich die Liste auf kleingeschriebene lokale Namen. Erst das Prüferkonto anlegen und erneut anmelden. Ein Konto kann eigene Pakete nie selbst freigeben.

## Browser Lite

Die Engine ist ein optionales, extern gebautes Artefakt. Das [Installationsskript](../tools/browser-lite.sh) verbindet eine feste Browser-Lite-Revision mit dem zugehörigen, per SHA-256 geprüften `engine-dist`-Archiv. Es benötigt Bash, curl, tar, unzip, npm und für den erstmaligen Abruf eine Anmeldung bei GitHub CLI mit Zugriff auf das Actions-Artefakt. Der Download ist umfangreich. Auf diesem Entwicklungsrechner wurde er bereits durchgeführt.

```bash
npm run browser-lite
```

Bei einem lokalen Checkout kann `LITE_REPO=../browser-lite` gesetzt werden. Ein bereits heruntergeladenes Archiv in `.vendor/dist.zip` wird verwendet, sofern die Prüfsumme stimmt. GitHub-Artefakte laufen ab. Für dauerhafte Installationen das geprüfte Archiv und die zugehörigen Quellen sichern. Bei einem Versionswechsel Commit, Artefakt-ID, Digest und Engine-Verzeichnis gemeinsam anpassen. Der [Quellcode mit Bauanleitung](https://github.com/BrowserProject/browser-lite/tree/1f3dd65fb06c4d928b5a1077959c29a02a4bc2e1) und die ausgelieferten Hinweise unter `/engine/THIRD_PARTY_NOTICES.txt` gehören zur Integration.

Lokal erkennt der Server die Engine beim Neustart. Im Compose-Betrieb `ENGINE=on` setzen und `docker compose up -d --force-recreate desktop` ausführen. Browser Lite im App Store installieren. Die Sitzung verwendet flüchtige Cookies. Lesezeichen werden im BrowserOS-Konto gespeichert. Die WebKit-Dateien liegen auf derselben Origin wie das jeweilige Browserfenster. Für das öffentliche Relay werden kurzlebige Einmaltickets benötigt. Das externe Wisp-Relay beschränkt Zieladressen und Ports. Für private Verbindungen ist ein getrenntes Gateway zuständig.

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

Die Sicherung stoppt die beteiligten Dienste kontrolliert, archiviert PostgreSQL, Objektspeicher, Realm-Import und Konfiguration, verschlüsselt das Archiv mit AES-256-GCM und startet die Dienste wieder. Der Betreiber plant das Wartungsfenster und den externen Transfer. Caddy-Zertifikate, die optionale Engine und die tsnet-Knotenidentität liegen außerhalb des Archivs. Für den Wiederanlauf werden Zertifikate neu bezogen und das Gateway bei Bedarf neu registriert.

Auf einem frischen Ziel mit leeren Volumes zuerst die passende Codeversion bereitstellen. Kein neues Setup ausführen. Das Archiv enthält Zugangsdaten der gesicherten Instanz. Vor einem Testlauf mit einer Kopie öffentlichen DNS und ausgehende Verbindungen entsprechend isolieren.

```bash
export BACKUP_KEY_FILE="$HOME/browseros-backup.key"
bash tools/restore.sh "$HOME/browseros-DATUM.bos"
docker compose up -d --build
```

Die Wiederherstellung prüft die Integrität vor dem Entpacken. Danach Anmeldung, Konten, Dateiinhalt, Store-Versionen und Berechtigungen prüfen. Vor einem Update ebenfalls ein Backup erstellen, Änderungen in einer Testinstanz prüfen und die bisherige Codeversion für den Rückweg behalten.

## Grenzen dieser Version

- Der aktuelle Stand ist für eine einzelne Instanz konzipiert. Die Metadaten eines Kontos liegen in einem versionierten Datensatz mit optimistischer Nebenläufigkeitskontrolle. Server-Sent Events lösen das Nachladen eines Snapshots aus. Ein dauerhaftes Delta-Journal, mehrere API-Replikate und Lasttests für öffentlichen Betrieb stehen aus.
- Die Standardquote beträgt 512 MiB pro Konto, konfigurierbar mit `QUOTA_MB`. Einzeldateien sind auf 16 MiB begrenzt. Zehn frühere Versionen werden aufbewahrt. ZIP-Archive unterstützen bis zu 100 Dateien auf einer Ebene. Offline werden fehlgeschlagene Dateiübertragungen im Browser vorgemerkt. Ein Offline-Start ist nicht implementiert.
- Der Server verarbeitet Dateiinhalt im Klartext. Ende-zu-Ende-Verschlüsselung und automatisierte physische Bereinigung unreferenzierter Objekte fehlen. Die Kontolöschung entfernt die BrowserOS-Kontodaten und Sitzungen. Das externe Identitätskonto, veröffentlichte Pakete und Backups unterliegen der getrennten Verwaltung des Betreibers.
- Der Store nutzt eine serverinterne HMAC-Prüfung, einen eingeschränkten Node-Prüfprozess, ein isoliertes iframe und manuelle Freigabe. Die Paketprüfung ist kein Malware-Scan. Vor öffentlichem Fremdcode-Betrieb fehlen eine separat abgeschottete Prüfstation, automatisierte Malware-Analyse, Schlüsselrotation, unabhängige Sicherheitsprüfung und ein erprobter Migrationspfad für App-Daten.
- Desktop-Prozesse sind logische Instanzen. Es gibt keine Garantien für CPU- und Speicherisolation, Host-Tastenkürzel oder die Ausführung nativer Windows-Programme. Die Oberfläche ist deutsch. Sprachoptionen betreffen Datum und Uhrzeit. Arbeitsbereiche speichern Layout und Dokument-IDs. Ungespeicherter Inhalt und laufende Verbindungen gehören nicht zum gespeicherten Zustand.
- Die Integration wurde lokal mit Chromium getestet. Weitere Browser, echte Tailnet-Ziele, Registrierung unter öffentlichem DNS, externe Backup-Zeitpläne und die Abnahme der Leistungs- und Barrierefreiheitsziele sind offen.
