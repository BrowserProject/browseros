# BrowserOS

[English](README.md)

Ein Desktop, der in einem Browser-Tab läuft: Fenster, Taskleiste und Startmenü, Dateien, die dem Konto auf jedes Gerät folgen, ein App Store mit abgeschotteten Apps und Browser Lite, ein echter WebKit-Browser als WebAssembly. Du betreibst ihn selbst.

![BrowserOS mit Explorer und Browser Lite](docs/desktop.webp)

> **Stand:** funktionsfähige Vorabversion für Entwicklung und kontrollierte Tests. Vor einer öffentlichen Freigabe die [Grenzen dieser Version](docs/betrieb.md#grenzen-dieser-version) lesen.

## Funktionen

- **Desktop.** Fenster verschieben, andocken, gruppieren und wiederherstellen, Suche, Arbeitsbereiche, helles und dunkles Design. Bedienbar mit Maus, Tastatur und Finger, vom Telefon bis zum großen Bildschirm.
- **Mitgelieferte Apps.** Explorer, Editor, Fotos, Medienplayer, Rechner, Terminal, Task-Manager, Aufnahme und ZIP-Archive.
- **Dateien und Abgleich.** Änderungen erscheinen sofort auf den anderen Geräten. Frühere Versionen bleiben erhalten, widersprüchliche Änderungen werden zur Kopie, und was während eines kurzen Ausfalls gespeichert wird, kommt später an.
- **App Store.** Apps sind ZIP-Pakete mit einem [Manifest](docs/spec/app-manifest.v1.schema.json). Sie laufen in einem abgeschotteten Rahmen und bekommen nur, was der Nutzer erlaubt. Jede Version wird von einem Prüfer freigegeben.
- **Browser Lite.** Öffnet Websites in einer eigenen WebKit-Engine auf Grundlage von [browser-lite](https://github.com/BrowserProject/browser-lite). Er ist langsamer als dein Browser, siehe [Messwerte](docs/betrieb.md#grenzen-dieser-version).
- **Private Dienste.** Ein optionales Gateway erreicht ausgewählte Dienste in einem Tailscale-Netz.

## Ausprobieren

Benötigt wird Node.js ab 24.10.

```bash
git clone https://github.com/BrowserProject/browseros.git
cd browseros
npm ci
npm run dev
```

<http://localhost:5173> öffnen. Du beginnst als Gast; damit die Daten bleiben, im Startmenü ein Konto anlegen. Alles liegt in `.data/`. Dieser Modus ist nur für den eigenen Rechner gedacht.

Browser Lite braucht seine Engine, einen Download von rund 140 MB. Danach den Server neu starten und Browser Lite im App Store installieren.

```bash
npm run browser-lite
```

## Selbst betreiben

Docker Compose startet den Desktop mit PostgreSQL, S3-Speicher, Keycloak für die Anmeldung und Caddy für HTTPS. `os`, `apps`, `login`, `browser` und `browser-private` der eigenen Domain auf den Server richten, dann:

```bash
node tools/setup.mjs self example.org
docker compose up -d --build --wait
```

Mit `self` legt nur der Administrator Konten an, mit `hosted` kann sich jeder registrieren. Der [Betriebsleitfaden](docs/betrieb.md) beschreibt erste Anmeldung, Einstellungen, Sicherung, Wiederherstellung und Updates.

## Dokumentation

| | |
| --- | --- |
| [Betrieb](docs/betrieb.md) | Installation, Einstellungen, Browser Lite, Tailscale, Sicherung, Grenzen |
| [Apps bauen](docs/apps.md) | Paketformat, SDK, Rechte, Prüfung. Die [Notizen-App](examples/notes) ist ein vollständiges Beispiel |
| [Entwicklung](docs/entwicklung.md) | Aufbau, Tests, Ablauf des Abgleichs, Lasttest |
| [Mitarbeiten](CONTRIBUTING.md) (englisch) | Vor einem Pull Request |
| [Sicherheit](SECURITY.md) (englisch) | Eine Schwachstelle melden |

Die Lizenzen aller enthaltenen Pakete und Schriften stehen unter Einstellungen → System → Lizenzen.
