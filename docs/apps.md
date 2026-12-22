# BrowserOS App-Spezifikation v1 – Entwurf

Eine App wird einmal gebaut und unabhängig vom Desktop veröffentlicht. Der Entwickler liefert ein Paket. Der Store prüft und signiert eine konkrete Version. Die Installation verknüpft diese Version mit einem Konto. Beim Start erzeugt BrowserOS eine Instanz in einem eigenen Fenster und stellt über das SDK die erlaubten Funktionen bereit.

## Ein eigenes Paket bauen

Im Projektstamm `npm ci` ausführen. Ein eigener App-Ordner braucht das Manifest und die unten gezeigten Dateien. Am einfachsten ist eine Kopie aus `examples/notes` mit dem [Beispielmanifest](spec/notes.manifest.json) als `manifest.json`. Für eigene Einreichungen die App-ID und den Namen ändern. Die mitgelieferte Notizen-ID gehört dem System.

```bash
npm run app:pack -- ./meine-app ./meine-app.bosapp
```

Das Werkzeug ergänzt das [SDK](../packages/sdk/index.js) unter `sdk.js`, sofern die Datei fehlt, und startet dieselbe Strukturprüfung wie der Server. Für eine erneute Paketierung einen neuen Ausgabepfad wählen. Die [Typdefinitionen](../packages/sdk/index.d.ts) beschreiben die Aufrufe für TypeScript. Das SDK wird im Fenster per `import { os } from './sdk.js'` aus einem externen Modul geladen. Inline-Skripte sind gesperrt.

Im Store als registrierter Benutzer „Einreichen“ öffnen und die Beschreibung, Änderungen und den Verweis auf prüfbare Quellen hinterlegen. Ein anderes Konto mit Prüferrolle bewertet die konkrete Fassung unter „Prüfung“. Der Store liefert beim nächsten Abruf die freigegebene Version. Die lokal mitgelieferte Referenz-App wird als vertrauenswürdiger Bestandteil des Desktop-Builds einmalig veröffentlicht.

**Implementierungsstand.** Der folgende Entwurf beschreibt den Zielvertrag. Bereits verfügbar sind Fensteraufrufe, Entwürfe, Dateihandles, privater Schlüsselwertspeicher, Mitteilungen, Zugriff auf einen benannten Dienst und die Ereignisse `file`, `activate`, `theme` und `visibility`. Das SDK überträgt Dateien als einzelne Nachrichten bis zum Dateilimit. Ein isolierter Entwickler-Testhost mit simulierten APIs, Ereignisse für Migrationen, vollständige Fehlercodes und eine separate Malware-Analyse bleiben offene Arbeit. Auf Geräten mit Maus gibt der Desktop dem Frame die Tastatur, sobald sein Fenster nach vorn kommt; welches Feld sie bekommt, entscheidet die App bei `activate`. Safari lässt ein Feld erst bei einem Tastendruck den Fokus nehmen, dort kommt `activate` deshalb mit dem ersten Buchstaben noch einmal. Siehe [Betriebsgrenzen](betrieb.md#grenzen-dieser-version).

## 1. Paket und Kompatibilität

`.bosapp` ist der vorgeschlagene Dateityp für ein ZIP-Archiv mit statischen Web-Ressourcen. Der Einstieg ist HTML. JavaScript, CSS, Bilder und optional WebAssembly werden mitgeliefert. Es gibt keine Installationsskripte, Serverprogramme oder ausführbaren Windows-Dateien. Die erste Version unterstützt die Installation freigegebener Pakete über den Store. Beim Öffnen einer heruntergeladenen Paketdatei kann der Store ihren Hash mit einer freigegebenen Version abgleichen.

```text
notes.bosapp
├── manifest.json
├── index.html
├── main.js
├── style.css
└── assets/
    └── notes.png
```

Das [Beispielmanifest](spec/notes.manifest.json) folgt dem [JSON-Schema](spec/app-manifest.v1.schema.json). Das Manifest beschreibt die Fähigkeiten der App. Beschreibung, Screenshots, Support, Datenschutzangaben, Lizenz, Quelltext zur Prüfung und Änderungsprotokoll gehören zur Einreichung. Der Store liefert die geprüfte Herausgeberidentität. Eine frei gewählte App-ID ist kein Identitätsnachweis.

| Feld | Regel |
| --- | --- |
| `manifestVersion` | Version des Dateiformats, hier 1 |
| `id` | Dauerhaft an einen Herausgeber gebundener, eindeutiger Namensraum. Kleinbuchstaben mit Segmenten wie `org.browserproject.notes` |
| `name`, `icon` | Anzeigename und lokales PNG. Der Store prüft den Namen und erzeugt eine sichere Vorschau des Symbols |
| `version` | Drei Zahlen wie `1.2.0`. Pro ID unveränderlich. Neue Versionen müssen numerisch höher liegen |
| `api` | Gleiche Hauptversion und mindestens die geforderte Nebenversion. Inkompatible Apps zeigen im Store eine Begründung |
| `entry` | Paketrelativer Einstieg. Datei und Symbol müssen existieren und die erwarteten Formate besitzen |
| `instances`, `window` | Standardmäßig eine Instanz. Ein erneutes Öffnen aktiviert sie und liefert ein Ereignis. Größen sind Wünsche, die Shell hält die Titelleiste erreichbar |
| `permissions`, `fileTypes` | Obergrenze der beantragten SDK-Funktionen und angebotene Zuordnungen. Der Nutzer bestimmt die Standard-App |

Das JSON-Schema prüft die Struktur. Der Paketprüfer kontrolliert zusätzlich doppelte JSON-Schlüssel, Namensbesitz, Version, tatsächliche Dateien und Kompatibilität. Das SDK liefert dieselbe Validierung für die lokale Entwicklung. Der Store veröffentlicht SDK-Dokumentation, eine Beispiel-App und ein lokales Testfenster mit simulierten Systemdiensten. Eine App darf jedes UI-Framework verwenden.

## 2. Grenzen zwischen Apps und System

| Klasse | Ausführung und Rechte |
| --- | --- |
| Systemkomponente | Als Teil der Desktop-Version gebaut und geprüft. Privilegierte Funktionen wie Prozessbeendigung sind nur intern zugänglich |
| Store-Paket | Isoliertes iframe auf dem Paketserver mit Sandbox und begrenztem SDK. Dies gilt auch für eigene Beispiel-Apps im Store |
| Betreiberintegration | Separat konfigurierte, überprüfte Origin für besondere Anforderungen wie Browser Lite. Vertrauensstellung kommt aus der Serverkonfiguration. Eine normale Einreichung kann sie nicht selbst beantragen oder aktivieren |

Der Paketserver liefert pro Version unveränderliche Inhalte unter dem geprüften Hash. Kein Sitzungszugang, keine Cookies und keine privaten Dateien auf diesem Host. Der Desktop importiert keinen fremden App-Code in seine JavaScript-Umgebung. App-Titel, Dateinamen und Store-Texte werden als Text behandelt. Rechte- und Anmeldedialoge liegen im vertrauenswürdigen Fensterrahmen.

**Sandbox für die erste Version.** Das iframe erlaubt Skripte, ohne `allow-same-origin`, Pop-ups, Formulare, Top-Navigation oder direkte Downloads. Die Antwort setzt die Sandbox zusätzlich per Header. Eine vom Host gesetzte Content Security Policy begrenzt Skripte, Stile und Bilder auf veröffentlichte Paketressourcen, sperrt direkte Netzwerkaufrufe, eingebettete Dokumente, Plug-ins und Formulare und begrenzt die erlaubten Elternseiten. Eine Permissions Policy schließt sensible Gerätefunktionen aus. Nur öffentliche statische Ressourcen erhalten die für ES-Module und COEP nötigen CORS-/CORP-Header. App-Daten laufen über das SDK.

Eine Web-Sandbox schützt nicht garantiert vor Datenweitergabe durch eine App, die bereits lesenden Zugriff erhalten hat. Beispielsweise kann ein Frame versuchen, seine eigene Seite zu wechseln. Navigation beendet den SDK-Kanal. Die Prüfung vor Veröffentlichung, begrenzte Datei-Auswahl und der Hinweis auf den Empfänger bleiben wichtig. Für besonders schützenswerte Inhalte muss der Betreiber die verfügbaren Apps einschränken können. [Sandbox-Regeln](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe), [CSP](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox) und [Nachrichtenaustausch](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage).

## 3. Start, Aufrufe und Lebenszyklus

1. Vor dem Start prüft die API Konto, Installation, freigegebene Version, Sperrstatus und Kompatibilität. Der Host bindet den Prozess an Konto, App-ID, Versionshash und eine neue Instanz-ID.
2. Ein einmaliger Zufallswert im URL-Fragment verbindet das erwartete Fenster mit dem Startvorgang. Der App-Client sendet eine Begrüßung an die genaue Desktop-Origin und überträgt einen Port eines `MessageChannel`. Bei einer Sandbox mit opaker Origin ist `event.origin` allein unbrauchbar. Der Host prüft zusätzlich das konkrete `event.source`, den einmaligen Wert, die Protokollversion, das Zeitfenster und den Startzustand. Betreiberintegrationen benötigen außerdem eine exakte Origin-Prüfung.
3. Danach läuft die Kommunikation ausschließlich über den gebundenen Port. Nachrichten enthalten Protokollversion, eindeutige Aufruf-ID, Methode und typisierte Parameter. App- und Kontoidentität kommen aus der Host-Bindung. Host und API prüfen Schema, Größenlimit, Rate, aktuelle Rechte und Ressourcenbesitz. Die App erhält keine Sitzungscookies, OAuth-Tokens, Speicherzugänge oder permanenten Schlüssel.
4. Die App meldet Bereitschaft und erhält Startgrund, Sprache, Design und gegebenenfalls ein ausgewähltes Dateihandle. Bei fehlender Antwort zeigt die Shell eine Neustartoption. Verborgene Fenster gelten wegen möglicher Browserdrosselung nicht automatisch als abgestürzt.
5. Der Host sendet Ereignisse für Aktivierung, Öffnen, Designwechsel, Sichtbarkeit, Rechteentzug, Zustandssicherung und Schließanfrage. Bei ungespeicherter Arbeit entscheidet der Nutzer über Speichern, Verwerfen oder Abbrechen.
6. Die Zustände sind `starting → running → closing → stopped`. Bei Startfehler oder Absturz folgt `failed`. Beim Ende schließt der Host Ports und Streams, widerruft Handles, entfernt das Frame und verwirft verspätete Nachrichten. Minimieren ändert nur die Sichtbarkeit. Versionswechsel starten eine neue Instanz.

**Beispiel der geplanten SDK-Verwendung** für eine bereits ausgewählte Textdatei. Das Handle ist eine kurzlebige Referenz. Die App erhält keinen allgemeinen Dateipfad.

```ts
const file = await os.files.open({ extensions: ['.txt', '.md'] })
const content = await os.files.readText(file.handle)
editor.setValue(content.text)
let revision = content.revision

saveButton.onclick = async () => {
  saveButton.disabled = true
  try {
    const saved = await os.files.writeText(file.handle, editor.getValue(), { ifRevision: revision })
    revision = saved.revision
  } catch (error) {
    showSaveError(error)
  } finally {
    saveButton.disabled = false
  }
}
```

Beim ersten Schreiben bestätigt der Nutzer das Schreibrecht. Die produktive App übernimmt nach jedem Speichern die neue Revision und behandelt Abbruch, fehlende Rechte, Konflikte, Verbindungsfehler und volle Speicherkontingente. Fehler haben stabile Codes wie `CANCELLED`, `DENIED`, `REVOKED`, `CONFLICT`, `OFFLINE`, `QUOTA` und `UNSUPPORTED`.

## 4. Öffentliche API und Rechte

| SDK-Bereich | Manifestrecht | Begrenzung |
| --- | --- | --- |
| `os.window`, `os.events` | Grundfunktionen | Eigener Titel, Schließen anfragen, ungespeicherten Zustand melden, Ereignisse empfangen |
| `os.draft` | Grundfunktion | Nicht gespeicherte Arbeit eines Fensters, nur in diesem Browser. Höchstens 4 Millionen Zeichen, siehe unten |
| `os.storage` | `storage.private` | Begrenzte, synchronisierte Schlüsselwerte pro Konto und App. Kein Zugriff auf fremde App-Daten |
| `os.files.open`, `readText`, `read` | `files.open` | Nur das im Systemdialog oder Explorer ausgewählte Dokument |
| `os.files.saveAs`, `writeText`, `write` | `files.save` | Explizite Zielauswahl oder bestätigtes Schreibrecht auf ein Handle. Bestehende Inhalte nur mit Revision überschreiben |
| `os.notifications.show` | `notifications.show` | Begrenzte Meldungen im BrowserOS-Benachrichtigungszentrum, Absender sichtbar |
| `os.clipboard.writeText` | `clipboard.writeText` | Bestätigte Nutzeraktion, abhängig von der Browserfreigabe. Kein stilles Lesen |

Eine Manifestangabe allein erteilt kein Recht. Der Dialog benennt App, Herausgeber, Aktion und Ressource. Dateihandles gelten für eine Instanz und werden bei deren Ende ungültig. Allgemeine Einwilligungen lassen sich in den Einstellungen widerrufen. Ein serverseitiger Zugriff muss der Instanz und dem bewilligten Umfang entsprechen. Neue Rechte nach Updates erfordern neue Zustimmung. Verweigerung führt zu einem behandelbaren Fehler. Große Dateien werden in begrenzten Abschnitten mit Abbruchmöglichkeit übertragen.

**Entwürfe.** Ein Neuladen, ein Absturz oder ein vom Gerät verworfener Tab beendet die App ohne Vorwarnung. Mit `os.draft` übergibt sie dem Desktop, was sie zum Weiterarbeiten braucht, und bekommt es zurück, sobald ihr Fenster wieder da ist.

```ts
editor.oninput = () => os.draft.keep(() => JSON.stringify({ text: editor.value, file, revision }))

const draft = await os.draft.get()
if (draft) ({ text: editor.value, file, revision } = JSON.parse(draft))
```

- `keep` nach jeder Änderung aufrufen. Das SDK ruft die übergebene Funktion höchstens einmal pro Sekunde auf, und wenn die Seite in den Hintergrund geht. Die letzte Sekunde vor einem Absturz kann also fehlen.
- `keep` meldet das Fenster als ungespeichert. `os.window.setDirty(false)` nach dem Speichern löscht den Entwurf, ebenso das Schließen des Fensters, die Deinstallation und die Abmeldung. Nach 30 Tagen verfällt er.
- `get` liefert den Entwurf aus der Zeit vor dem Neustart oder `null`. Ein Entwurf gehört zu Konto, App und Fenster. Andere Fenster, Apps und Konten sehen ihn nicht. Er verlässt den Browser nicht.
- Dateihandles, die beim Sichern gültig waren, lassen sich nach der Wiederherstellung weiter lesen, solange dieselbe Version der App installiert ist. Vor dem ersten Schreiben fragt der Desktop erneut. Weicht die Revision von `readText` von der gemerkten ab, gibt es inzwischen eine neuere Fassung.
- Ein zu großer Entwurf wird nicht übernommen, der vorige bleibt erhalten. Nach einem Wechsel der App-Version kommt der Entwurf zurück, seine Dateihandles nicht.

Ein wiederhergestelltes Fenster ohne Entwurf erhält seine Datei erst nach einer neuen Freigabe. Der Desktop fragt danach, sobald das Fenster im Vordergrund ist.

Mit `services.request` kann eine vom Betreiber zugelassene App nach Einzelbestätigung den Inhalt eines benannten Dienstes per GET lesen. Das Ziel samt Pfad ist fest konfiguriert. Eine Antwort ist auf 1 MiB begrenzt. Das aktuelle Schema lehnt allgemeine Netzwerk- und Administratorrechte ab. [Netzwerkkonzept im Umsetzungsplan](plan.md#5-browser-lite-und-private-dienste).

## 5. Offener Store mit Prüfung jeder Version

1. **Einreichen.** Ein registrierter Herausgeber reserviert eine ID und lädt Paket, Metadaten, prüfbare Quellen und Bauanleitung in die Quarantäne. Die API begrenzt Größe und Häufigkeit. Keine Datei ist vor der Freigabe öffentlich ausführbar.
2. **Automatisch prüfen.** Ein isolierter Prozess ohne Netzwerk und Produktionsgeheimnisse prüft Archivgröße, entpackte Größe, Eintragszahl, Pfade, Links, Namenskollisionen, Dateitypen, Malware-Befund, Manifest und Abhängigkeiten. Er verwirft absolute Pfade, Traversierung, weitere Archive und doppelte Einträge. Das Paket darf keine Installationsskripte ausführen. [OWASP-Dateiupload](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).
3. **Manuell prüfen.** Eine andere Person mit Prüferrolle sieht Paket-Hash, Änderungen gegenüber der Vorversion, beantragte Rechte, Datenschutzangaben und Testergebnis. Sie testet mit synthetischen Daten in einer isolierten Umgebung und dokumentiert Freigabe, Ablehnung oder Rückfragen. Geänderte Inhalte benötigen eine neue Prüfung. Niemand genehmigt die eigene Einreichung.
4. **Veröffentlichen.** Ein getrennter Dienst signiert eine eindeutige Zuordnung von App-ID, Herausgeber, Version, Manifest und SHA-256 des Pakets. Nur freigegebene Artefakte erscheinen im Katalog. Paketserver und Installer prüfen die signierte Zuordnung. Schlüsselrotation und Sperren gehören zum Betriebsplan.
5. **Installieren und aktualisieren.** Nach Bestätigung speichert der Server die konkrete Version im Konto. Updates wechseln erst nach erfolgreicher Prüfung, Zustimmung zu Mehrrechten und Sicherung betroffener App-Daten. Offene Instanzen bleiben bis zum Neustart auf ihrer Version, sofern sie nicht gesperrt wurde. Bei Fehlschlag bleibt die letzte zulässige Version verfügbar. Datenmigrationen benötigen einen getesteten Rückweg.
6. **Entfernen oder sperren.** Deinstallation beendet die App, entfernt Pins, Zuordnungen und Rechte und fragt nach dem Löschen ihrer privaten Daten. Eigene Dokumente bleiben erhalten. Gemeldete Versionen können gesperrt werden. Die API verweigert weitere Aufrufe und benachrichtigt aktive Geräte. Nach Verbindungsverlust laufen kurzlebige Berechtigungen aus. Gesperrte Versionen dürfen auch durch Rollback nicht zurückkehren.

## 6. Nachweis für die erste Freigabe

Die Beispiel-App wird außerhalb der Desktop-Abhängigkeiten gebaut. Ein normaler Herausgeber reicht sie ein. Eine andere Person gibt die Version frei. Die Installation funktioniert ohne neuen Desktop-Build. Tests müssen mindestens diese Fälle einschließen.

- Eine ungültige Version, ein Archiv mit problematischem Pfad und ein nachträglich verändertes Paket werden abgewiesen.
- Eine zweite App kann ein kopiertes Handle nicht verwenden. Eine Nachricht aus einem anderen Fenster scheitert. Die vorherige Instanz verliert nach dem Neustart alle Zugriffe.
- Eine verweigerte Dateifreigabe, ein abgelehntes Update und ein voller Speicher führen zu verständlichen Meldungen und erhalten das Original.
- Ein Update erscheint erst nach erneuter Prüfung. Bei neuen Rechten bleibt die bisherige Version bis zur Zustimmung aktiv, sofern sie freigegeben bleibt.
- Entzug eines Rechts, Sperrung einer Version und Abmeldung werden bei geöffnetem Fenster sowie nach Wiederverbindung getestet.
