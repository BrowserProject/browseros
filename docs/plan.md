# BrowserOS – Produkt und Umsetzung

Dieser Plan beschreibt das Zielbild. Der [aktuelle Funktionsumfang](../README.md) und die [Betriebsgrenzen](betrieb.md#grenzen-dieser-version) dokumentieren den Stand der Umsetzung.

## 1. Vereinbarte Richtung

| Entscheidung | Konsequenz für die erste Version |
| --- | --- |
| Desktop und Laptop, Windows 11 als Bedienvorbild | Eigene Gestaltung, vertraute Fenster, Tastatur und Maus als gleichwertige Eingaben |
| Eigenes Backend ab dem ersten Stand | Anmeldung, Kontentrennung, Dateiversionen und Synchronisierung gehören zum Kern |
| Selbst gehostet und als Hosted-Instanz mit Docker Compose | Ein Server, eigene Domain mit Subdomains, Anleitung für Einrichtung, Sicherung und Wiederherstellung |
| Offener Store mit redaktioneller Freigabe | Jeder registrierte Entwickler darf einreichen. Jede Erstveröffentlichung und jedes Update durchlaufen eine Prüfung |
| BrowserProject/browser-lite als installierbare App | Eigene Origin, WebAssembly, eigener Netzwerkdienst und Integration der Datei-Dialoge |
| Tailscale für private Webseiten und Dienste | Zugriff aus Browser Lite und ausdrücklich freigegebenen Apps, begrenzt auf die ausgewählten Dienste |

Die folgenden technischen Entscheidungen sind Vorschläge für den Bau. Der Name BrowserOS, das Paketformat und die Beispiel-Domains sind Arbeitsnamen.

## 2. Was der Desktop können soll

Eine Sitzung läuft in einem Browser-Tab oder im eigenen installierten Web-App-Fenster. Ein Prozess bezeichnet eine laufende BrowserOS-App mit ihren Fenstern und Verbindungen. Windows-Programme, Treiber, echte Prozesse des Endgeräts und globale Betriebssystemtasten gehören zum Host. Der Task-Manager benennt die Datenquelle jeder Messung. Reservierte Tastenkürzel erhalten Alternativen im Desktop.

**Erster Eindruck.** Nach der Anmeldung sieht man direkt den Desktop mit eigenem Hintergrund, wenigen Symbolen, zentrierter Taskleiste, Uhr und Statusbereich. Das Startmenü kombiniert Suche, angeheftete Apps und zuletzt geöffnete Dateien. Ein Doppelklick auf ein Dokument startet die passende App. Rechtsklick, Ziehen, Mehrfachauswahl, Umbenennen und Rückgängig folgen in Explorer und Desktop denselben Regeln. Systemdialoge und Freigaben erscheinen immer in der Oberfläche des Desktops außerhalb der App.

| Bereich | Umfang der ersten vollständigen Desktop-Version |
| --- | --- |
| Fenster | Fokus, Reihenfolge, Verschieben, Größenänderung, Minimieren, Maximieren, Wiederherstellen, Schließen mit Prüfung ungesicherter Arbeit, Andocken an Kanten und Ecken, Fensterübersicht |
| Desktop und Taskleiste | Sortierbare Symbole und Verknüpfungen, angeheftete und gruppierte Apps, Vorschau soweit möglich, Kontextmenüs, Suche, Schnellaktionen, Benachrichtigungen, Kalender, Sperren und Abmelden |
| Explorer | Start, Desktop, Dokumente, Bilder, Downloads, Favoriten und Papierkorb. Tabs, Pfadleiste, Vor und Zurück, Suchfilter, Liste und Raster, Kopieren, Verschieben, Import, Export, Wiederherstellen, „Öffnen mit“ und Versionskonflikte |
| Einstellungen | Konto und Geräte, Sitzungen widerrufen, Synchronisierung, Speicher, Standard-Apps, Berechtigungen, Sprache, Zeitzone, Tastenkürzel und Barrierefreiheit. Helles und dunkles Design, Akzent, Hintergrund aus eigenen Bildern, Ausrichtung und Verhalten der Taskleiste, Skalierung und reduzierte Bewegung |
| Task-Manager | Laufende Apps, Version, Fenster, Startzeit, Antwortstatus, aktive Freigaben, Transfers und belegter App-Speicher. Schließen, Beenden erzwingen und Neustart. Keine geschätzten CPU- oder RAM-Prozentwerte als echte Messungen ausgeben |
| Store | Suche, Kategorien, Details, Herausgeber, Versionsverlauf, benötigte Rechte, Installation, Bibliothek, Updates, Deinstallation, Meldungen sowie Bereiche zum Einreichen und Prüfen |
| Mitgelieferte Werkzeuge | Texteditor und Bildbetrachter für Dateizuordnungen, Rechner als kleine Referenz-App. Notizen separat als reguläres Store-Paket. Später Terminal für BrowserOS-Befehle, Archivverwaltung, Medienplayer und Bildschirmaufnahme nach Browserfreigabe |

Alle sichtbaren Schalter haben eine nachprüfbare Wirkung. Ein Einstellungsregister beschreibt Schlüssel, Typ, Standardwert, Geltungsbereich und Migration. Deutsch ist die erste Sprache, Texte stehen in Sprachdateien. Fokusmarkierungen, Screenreader-Beschriftungen, hoher Kontrast, Zoom, reduzierte Bewegung und Bedienung ohne Ziehen gehören in die UI-Bausteine.

### Der eigene Ansatz – Arbeitsbereiche

Ein Nutzer kann später „Projekt wieder aufnehmen“ wählen. Der Arbeitsbereich merkt sich offene Dokumente über stabile IDs, App-Ansichten und ein relatives Fensterlayout. Auf einem kleineren Laptop werden aus zwei nebeneinander liegenden Fenstern bei Bedarf zwei maximierte Fenster. Apps liefern dazu kleine, versionierte Zustandsdaten. Zugriffsrechte und private Verbindungen werden separat geprüft. So kann das System eine Arbeit auf einem anderen Gerät fortsetzen, ohne laufenden Arbeitsspeicher oder Anmeldedaten zu kopieren. Der Kern erhält die IDs und Wiederherstellungsereignisse früh. Die eigentliche Projektansicht folgt nach dem Desktop.

## 3. Aufbau des Systems

Vorschlag für den Start ist ein TypeScript-Monorepo mit npm Workspaces, React und Vite für den Desktop, Fastify für die API, PostgreSQL und einem S3-kompatiblen Objektspeicher. Ein modularer Server und ein separater Prüfprozess reichen zunächst aus. Kleine Pakete haben genau definierte öffentliche Exporte. Die App-Schnittstelle bleibt unabhängig von React.

| Geplanter Ort | Verantwortung |
| --- | --- |
| `apps/desktop` | Start, Anmeldung, Desktop, Taskleiste, Startmenü, Fensterdarstellung und Einbindung der System-Apps |
| `packages/core` | UI-unabhängige Zustandsübergänge für Prozesse, Fenster, Befehle, Sitzungen, Dateizuordnungen und Freigaben |
| `packages/contracts` | Versionierte Schemata und Typen für API, Ereignisse, App-Manifest und Nachrichten |
| `packages/ui` | Designvariablen, Symbole, Menüs, Dialoge, Listen, Steuerelemente und zugängliche Interaktionen |
| `packages/runtime` und `packages/sdk` | Isolierte App-Fenster und Prüfung von Aufrufen auf der Hostseite, kleine öffentliche Bibliothek auf der App-Seite |
| `packages/files` und `packages/sync` | Virtuelles Dateisystem, lokaler Cache, Warteschlange, Abgleich und Konflikte |
| `apps/system/*` | Explorer, Einstellungen, Task-Manager und Store als getrennte Module |
| `apps/api` | Identitäten, Sitzungen, Kontorechte, Metadaten, Dateien, Änderungen, Katalog, Freigaben und Auditprotokoll |
| `apps/reviewer` | Isolierte Verarbeitung der eingereichten Archive und Prüfberichte |
| `apps/browser-lite` und `services/*` | Installierbare Browser-Integration, öffentliches Relay und optionaler privater Netzwerkzugang |
| `examples/notes`, `tests`, `infra` | Unabhängig gebaute Referenz-App, gemeinsame Tests, Compose, Migrationen und Betriebsanleitung |

**Regeln für Erweiterungen.** Die Shell zeichnet Fenster anhand des Kernzustands. Explorer, Desktop und Dateiauswahl benutzen denselben Dateidienst. Ein Befehl wie „Öffnen“ wird für Kontextmenü, Tastatur, Suche und Doppelklick einmal registriert. Die Registry ordnet Dateitypen installierten Apps zu. Der Task-Manager beobachtet dieselbe Prozessverwaltung wie die Taskleiste. Store-Apps importieren allein das SDK oder sprechen dessen Protokoll. Ein Architekturtest verhindert direkte Importe von Shell und Server in den Kern. Neue Standard-Apps erfordern keine Fallunterscheidung in der Shell.

**Start und Ausfall.** Sitzung prüfen, Kontozustand und lokale Warteschlange abgleichen, Sperrliste und App-Versionen prüfen, Shell zeichnen, danach Fenster einzeln wiederherstellen. Wiederholt abstürzende Apps bleiben geschlossen. Ein abgesicherter Start überspringt alle optionalen Apps. Ein Prozess besitzt eine eindeutige Instanz-ID und kann mehrere Fenster haben. Beim erzwungenen Ende verwirft der Host seine Verbindungen, Freigaben und ausstehenden Aufrufe. Bereits bestätigte Schreibvorgänge bleiben gültig. Web-Frames garantieren keine eigene CPU- oder Speicherquote.

## 4. Konto, Daten und Synchronisierung

**Anmeldung.** Für Compose empfehle ich einen selbst gehosteten OpenID-Connect-Anbieter wie Keycloak. Die API übernimmt den Authorization Code Flow mit PKCE, prüft Rücksprung, State und Nonce und verwaltet Tokens serverseitig. Der Desktop erhält ein kurzlebiges, erneuerbares, hostgebundenes Sitzungscookie mit `__Host-`, Secure, HttpOnly und SameSite=Lax. Schreibzugriffe prüfen Origin und CSRF-Schutz. Sperren verlangt erneute Authentifizierung. Abmelden beendet aktive Apps, widerruft die Sitzung und entfernt lokale Kontodaten nach Klärung ungesendeter Änderungen. Betreiber und Prüfer verwenden Mehrfaktor-Anmeldung. [OAuth-Sicherheit](https://www.rfc-editor.org/rfc/rfc9700.html) und [Sitzungsverwaltung](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

**Datenmodell.** Eine stabile interne Benutzer-ID wird über Anbieter und Subject ermittelt. Alle privaten Ressourcen sind einem Konto zugeordnet. Die API leitet das Konto aus der Sitzung ab und prüft Eigentum bei jedem Zugriff, auch bei Datei-Downloads und Live-Ereignissen. Zusammengesetzte Schlüssel verhindern Verweise zwischen Konten.

| Daten | Ablage und Verhalten |
| --- | --- |
| Benutzer, Geräte, Sitzungen, Rollen | Identitätsanbieter für Anmeldung, PostgreSQL für die Zuordnung und BrowserOS-Sitzungen |
| Ordner, Dateien, Versionen, Papierkorb | PostgreSQL für stabile IDs, Eltern, Namen, Revisionen und Verweise. Unveränderliche Inhalte in privatem Objektspeicher. Verschieben ändert die ID nicht |
| Einstellungen, installierte Versionen, Pins, App-Daten | Pro Konto und Schlüssel bzw. App. Hintergrund verweist auf eine Datei. Die Registry enthält die gewählte App-Version |
| Fensterpositionen, Zoom, Gerätefreigaben, lokale Entwürfe | Gerätespezifisch. Ein Pixel-Layout wird nie blind auf andere Bildschirme übertragen |
| Store, Herausgeber, Prüfberichte und Freigaben | Getrennt von Kontodaten. Quarantäne, veröffentlichte Artefakte und Nutzerdaten haben getrennte Speicherrechte |
| Änderungsjournal und bereits ausgeführte Aktionen | Fortlaufender Cursor pro Konto, eindeutige Aktions-ID pro Client, explizite Löschereignisse |

**Speichern und Abgleich.**

1. Der Client hält bearbeitete Inhalte in IndexedDB, bei größeren Dateien optional im Origin Private File System. Er zeigt „lokal vorgemerkt“, „synchronisiert“ oder einen konkreten Fehler. Lokaler Speicher kann [begrenzt oder gelöscht werden](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria). Ein fehlgeschlagener lokaler Schreibvorgang darf keinen Erfolg melden.
2. Die API prüft Sitzung, Freigabe, Quote und erwartete Revision. Sie nimmt Inhalte gestreamt entgegen, prüft Größe und Hash und schreibt eine neue unveränderliche Version. Eine Datenbanktransaktion aktualisiert Verweis, Revision, Aktions-ID und Journal. Verwaiste Uploads werden später bereinigt.
3. Ein Server-Sent-Event meldet neue Änderungen. Geräte holen Deltas ab ihrem Cursor, nach Verbindungsabbruch ebenfalls. Ein abgelaufener Cursor löst einen neuen konsistenten Snapshot aus. Offene lokale Aktionen bleiben erhalten. Bei doppelter Übertragung derselben Aktion kommt dasselbe Resultat zurück.
4. Bei gleichzeitiger Änderung wird die veraltete Revision abgewiesen. Der Client sichert die lokale Fassung als Konfliktkopie und zeigt beide Versionen. Löschen gegen Bearbeiten landet in der Wiederherstellungsansicht. Einstellungen werden pro Schlüssel abgeglichen. Sicherheitsentscheidungen wie Widerruf haben Vorrang.
5. Die erste Version erfordert eine Verbindung für Anmeldung, Store, Start fremder Apps und Netzwerkdienste. Ein kurzzeitiger Ausfall beim Schreiben lässt sich überbrücken. Vollständiger Offline-Start folgt später. Mehrere Tabs koordinieren das Senden, die API schützt zusätzlich vor Doppelbuchungen.

**Datenschutzgrenze.** TLS, geschützte Server-Volumes und verschlüsselte externe Backups sind vorgesehen. Der Serverbetreiber kann im vorgeschlagenen Modell Benutzerdateien lesen. Ende-zu-Ende-Verschlüsselung würde Schlüsselwiederherstellung, Vorschau und Suche verändern und sollte bei Bedarf vor dem Speicherbau entschieden werden. Sitzungsgeheimnisse, aktive Dateifreigaben, Tailscale-Schlüssel und Browser-Cookies sind von der normalen Synchronisierung ausgeschlossen.

## 5. Browser Lite und private Dienste

**Browser Lite.** Der [Einbettungsleitfaden](https://github.com/BrowserProject/browser-lite/blob/main/docs/embedding.md) beschreibt WebKit in WebAssembly mit Workern, eigenem Speicher und einem Wisp-Relay. Das Projekt stellt bereits eine [Transport-Schnittstelle](https://github.com/BrowserProject/browser-lite/blob/main/packages/core/src/types.ts) mit `openTCP(host, port)` bereit. Darauf lässt sich die Netzwerkintegration aufbauen. Browser Lite bleibt ein separat versioniertes Projekt. Sein Adapter übersetzt Fenster, Sitzung, Dateiauswahl und Downloads in BrowserOS-Aufrufe.

- Browser Lite wird als separat installierbare, vom Betreiber bereitgestellte Integration auf eigener Origin ausgeliefert. Engine und Bibliothek stammen aus demselben Release. Die Engine wird erst beim Start geladen. Für die Weitergabe ist die [Lizenzdokumentation](https://github.com/BrowserProject/browser-lite/blob/main/docs/licensing.md) Teil der Release-Prüfung.
- Der Desktop und das Browser-Fenster benötigen HTTPS und passende COOP-/COEP-Header, inklusive Worker- und Cache-Antworten. Das Browser-Fenster erhält gezielt die Delegation für `cross-origin-isolated`. Die Engine kommt von der Origin des Browser-Fensters. Keine fremden Analyse-Skripte. Speicher und Profile sind nach Konto zu trennen und beim Kontowechsel zu schließen. Die normale Store-Sandbox bleibt davon unabhängig.
- Der erste technische Test muss Login per Weiterleitung, eine gewöhnliche Store-App und Browser Lite gleichzeitig unter den echten Headern zeigen. Prüfen, ob `crossOriginIsolated`, Worker, Speicher, Login-Rückkehr und Download funktionieren. Andernfalls Browser Lite auf seiner eigenen Origin als separates Browserfenster anbieten und die Einschränkung kennzeichnen. Die Shell funktioniert auch ohne Engine.
- Das öffentliche Relay verlangt kurzlebige, zweckgebundene Tickets und begrenzt Ziele, Ports, Laufzeit und Datenvolumen gemäß den [Sicherheitshinweisen des Projekts](https://github.com/BrowserProject/browser-lite/blob/main/docs/security.md). Es hat keinen Zugang zum privaten Netzwerk. Die erste Version verspricht keine vollständige Kompatibilität mit jeder Website.

**Vorschlag für Tailscale.** Eine installierbare App „Private Dienste“ verwaltet Freigaben. Ein optionaler, vom Betreiber eingerichteter Go-Dienst nutzt [tsnet](https://tailscale.com/docs/features/tsnet) als eigenen Tailscale-Knoten im Compose-Stack. Er erreicht mit [Tailscale Grants](https://tailscale.com/docs/features/access-control/grants) nur freigegebene Ziele. Der Zugriff reicht bis zu ausgewählten BrowserOS-Apps. Am Netzwerk des physischen Rechners ändert sich nichts.

1. Der Betreiber verbindet zunächst ein eigenes Tailnet und hinterlegt benannte Dienste mit festen Zielen, etwa „Wiki“. Zugriffe erscheinen im Tailnet unter der Identität des Gateways. Die Zuordnung zum jeweiligen BrowserOS-Konto übernimmt der Dienst. Für getrennte Kunden-Tailnets wären getrennte Instanzen und Schlüssel nötig.
2. Der Nutzer wählt „Wiki in Browser Lite öffnen“. Der Kern prüft Konto, App, Gerätefreigabe und Ziel. Er erteilt eine kurzlebige Berechtigung für genau diesen Dienst. Das Gateway prüft sie ebenfalls. Ein Dienstname aus der Eingabe allein reicht nie.
3. Ein eigenes Browser-Lite-Fenster auf getrennter Origin mit eigenem, zunächst flüchtigem Profil für private Dienste verwendet einen begrenzten Transport. Es darf nur das ausgewählte Ziel und explizit freigegebene Abhängigkeiten erreichen. Öffentliche Seiten erhalten keinen Zugang über dieses Profil. Bei Verbindungsverlust oder verweigerter Freigabe findet kein Ausweichen auf das öffentliche Relay statt.
4. Andere genehmigte Apps erhalten später über eine versionierte SDK-Erweiterung einen spezifischen Dienstzugriff, etwa lesend auf einen bestimmten API-Pfad. Der Gateway-Dienst prüft auch umgeleitete Ziele und erlaubte Methoden. Das normale App-Paket kann keine Netzwerkroute installieren.
5. Trennen, Rechteentzug, Prozessende und Abmeldung schließen aktive Verbindungen. Ein Test mit zwei Benutzern und einer unberechtigten App muss die Trennung belegen. In Protokollen stehen Dienst-ID und Ergebnis, keine Seiteninhalte, Tokens oder vollständigen URLs.

Ein direkter WebAssembly-Client bleibt eine Alternative, wenn das Tailnet später pro Sitzung eine eigene Geräteidentität sehen soll. Die [Tailscale SSH Console](https://tailscale.com/docs/features/tailscale-ssh/tailscale-ssh-console) demonstriert einen temporären Client im Browser. Die Eignung dieser Technik als allgemeiner Browser-Lite-Transport erfordert einen separaten Versuch.

## 6. Betrieb auf dem eigenen Server

Ein Compose-Projekt nutzt ein Reverse-Proxy-Frontend mit automatisiertem TLS, die Desktop-Dateien, API, Identitätsanbieter, PostgreSQL, Objektspeicher, Paketserver und Prüfprozess. Relay und privates Gateway lassen sich separat aktivieren. Die API und die installierten Apps lassen sich unabhängig aktualisieren.

| Beispiel-Adresse | Aufgabe |
| --- | --- |
| `os.example.org` | Desktop und API unter `/api/v1`, hostgebundene Sitzungen |
| `login.example.org` | Identitätsanbieter mit fest registrierter Rücksprungadresse |
| `apps.example.org` | Unveränderliche Store-Pakete unter ihrem Hash in einer Sandbox ohne eigene Herkunftsrechte |
| `browser.example.org` | Browser Lite, Worker und Engine, getrennt vom Desktop |
| `browser-private.example.org` | Getrennte Engine für private Dienste ohne gemeinsam genutzte Browserdaten |
| `relay.example.org` | Nur authentifizierte öffentliche Browser-Verbindungen |
| `private.example.org` | Optionale authentifizierte Verbindung zum privaten Gateway |

Datenbank, Speicherkonsole und interne Dienste erhalten keine öffentlichen Ports. Die Rollen des Prüfprozesses, der Freigabe und des Paketservers sind getrennt. Geheimnisse werden außerhalb des Repositorys bereitgestellt. Der Prüfprozess bekommt weder den Docker-Socket noch Produktionszugänge. Images sind versionsgebunden. Gesundheitsprüfungen, Migrationen und ein dokumentierter Rückweg gehören zu jedem Release.

**Betriebsabnahme.** Eine frische Installation umfasst DNS, TLS, Ersteinrichtung des Administrators, Prüfung des verfügbaren Speichers und einen Test-Login. Regelmäßige externe Sicherungen enthalten Datenbank, zugehörige Objektversionen, Identitätsanbieter, Konfiguration und gesicherte Schlüssel. Ein Wiederherstellungstest auf einer leeren Instanz prüft Anmeldung, Dateihashes und installierte Versionen. Metriken für Fehler, Speicherstand, Warteschlangen und Sync-Verzögerung dürfen keine Dateiinhalte enthalten. Benutzer können Daten exportieren, Sitzungen beenden und Kontolöschung auslösen.

## 7. Reihenfolge und Abnahme

Jede Etappe liefert ein vorführbares Ergebnis. Die ersten drei bilden gemeinsam den ersten Kern. Die öffentliche Öffnung des Stores setzt die Prüfung der Sicherheitsgrenzen voraus.

| Etappe | Lieferumfang | Abnahme |
| --- | --- | --- |
| 0 · Risiken prüfen | Workspace, CI, Compose-Grundgerüst, HTTPS-Testumgebung mit mehreren Origins, OIDC-Rückkehr, App-Nachrichten und Browser-Lite-Probe | In derselben Sitzung laufen eine isolierte Beispiel-App und die Engine oder eine dokumentierte Ausweichlösung. Fremde Nachrichten und Zugriff auf Desktop-Speicher sind gesperrt |
| 1 · Desktop mit Konto | Anmeldung, Kernel, Fenster, Start, Taskleiste, einfacher Explorer und Editor, Datei-API, erstes Hintergrundbild | Auf Gerät A eine Datei speichern und auf Gerät B wieder öffnen. Zweites Konto hat keinen Zugriff. Fenster bleiben nach Größenänderung erreichbar |
| 2 · Installierbare Fremd-App | SDK, Paketprüfung, Entwickler- und Prüferbereich, Katalog, Installation, Rechte, Task-Manager, Updates und Entzug | Ein separater Entwickler reicht Notizen ein. Vor Freigabe ist sie unsichtbar. Nach Freigabe funktioniert der [gesamte erste Test](../README.md). Auch ein Update muss geprüft werden |
| 3 · Vollständiger Desktop | Alle Funktionen aus Abschnitt 2, Synchronisierung mit Konflikten, Wiederanlauf, Export, Tastatur und Barrierefreiheit | Dateioperationen, Papierkorb, zwei konkurrierende Geräte, voller Speicher, Verbindungsabbruch und defekte App sind reproduzierbar getestet |
| 4 · Browser und Netzwerk | Browser Lite im Store, öffentlicher Internetzugang, separate private Verbindung, Freigabe eines Dienstes für eine weitere App | Öffentliche Website laden, Download im Explorer speichern, internes Wiki nur nach Freigabe öffnen, Zugriff während der Nutzung entziehen |
| 5 · Betriebsfreigabe | Sicherheitsprüfung, Last- und Wiederherstellungstests, Updatepfad, Moderation, Entwicklerdokumentation | Auf leerem Server installieren, Backup zurückspielen, beschädigtes App-Update zurücknehmen, gemeldetes Paket sperren und laufende Sitzungen beenden |
| Danach · Arbeitsbereiche | Benannte Projekte, zustandsbasierte Wiederaufnahme, virtuelle Desktops, weitere Apps | Projekt zwischen verschieden großen Bildschirmen wechseln, ohne neue Rechte zu erteilen |

**Teststrategie.** Unit- und Eigenschaftstests decken Fensterzustand, Pfade, Rechte und Konflikte ab. Vertragstests verbinden Schema, SDK, Host und API. Integrationstests verwenden echte Datenbank und Objektspeicher. Automatisierte End-to-End-Tests laufen mit getrennten Konten und Browserkontexten, darunter Login, Upload, Freigabe, Widerruf und Update während einer laufenden Sitzung. Browserziele sind zuerst Chrome und Edge auf Desktop, danach Firefox und Safari mit dokumentierter Funktionsmatrix. Vor jeder Freigabe werden Tastaturbedienung, Fokus, Kontrast und unterschiedliche Displaygrößen geprüft. Produktionsdaten werden für Tests nicht benötigt.

**Erste messbare Ziele** auf einem festgelegten Referenz-Laptop sind ein interaktiver Desktop innerhalb von zwei Sekunden nach Rückkehr vom Login bei warmem Cache und eine flüssige Fensterbewegung bei zehn Standardfenstern. Netzwerk, Testdaten und Hardware werden mit dem Ergebnis dokumentiert. Die schweren Browser-Lite-Dateien gehören nicht zum Startbudget.
