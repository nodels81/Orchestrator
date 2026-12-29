# Papyra – PDF-Werkstatt

Eigenständige PDF-App im Browser (kein Server, keine Anmeldung, Dateien verlassen den Rechner nicht).

**Starten:** im Ordner `pdf-app` einen kleinen Webserver öffnen und `http://localhost:8000` aufrufen:

```bash
python3 -m http.server 8000
```

(Ein Doppelklick auf `index.html` reicht nicht, weil Browser JavaScript-Module von `file://` blockieren.)

## Installieren

**Windows:** `Papyra-Setup-1.0.0.exe` ausführen. Das Setup legt Startmenü- und Desktop-Verknüpfung an und bietet
Papyra unter „Öffnen mit“ für PDF-Dateien an. Gebaut wird der Installer automatisch von GitHub Actions
(`.github/workflows/papyra-windows.yml`) bei jeder Änderung an `pdf-app/`; die Datei liegt dann beim jeweiligen
Lauf unter *Artifacts*. Ein Tag `papyra-v1.0.0` legt sie zusätzlich auf der Releases-Seite ab.
Das Setup ist nicht signiert, Windows SmartScreen fragt deshalb beim ersten Start nach („Weitere Informationen“ → „Trotzdem ausführen“).

Selbst bauen (unter Windows, Node 22):

```bash
cd pdf-app/desktop && npm ci && npm run dist:win
```

**iPhone und iPad:** Papyra läuft dort als Web-App vom Home-Bildschirm, offline, ohne App Store.
`.github/workflows/papyra-web.yml` stellt `pdf-app/` über GitHub Pages bereit (einmalig in den Repo-Einstellungen
unter *Pages* die Quelle „GitHub Actions“ wählen). Dann die Adresse in Safari öffnen → Teilen → „Zum Home-Bildschirm“.
Eine echte App-Store-App bräuchte ein Apple-Entwicklerkonto (99 € im Jahr) und einen Mac oder macOS-Build-Server zum Signieren.

## Was sie kann

| Bereich | Funktionen |
|---|---|
| Ansehen | PDF öffnen oder hineinziehen, Zoom (Breite, ganze Seite, 25–400 %), Seitenminiaturen, Sprung zu Seite, Volltextsuche mit Markierung |
| Kommentieren | Text, Datum, Haken, Kreuz, Markieren, Freihand, Rahmen, Abdecken, Bild – verschieben, Größe ändern, Farbe, Entf zum Löschen, Rückgängig/Wiederholen |
| Unterschreiben | Zeichnen oder Namen tippen; die letzte Unterschrift wird lokal im Browser gemerkt |
| Formulare | Felder (Text, Häkchen, Auswahl) ausfüllen; sie bleiben ausfüllbar, solange nur eine Datei bearbeitet wird |
| Seiten | Drehen, verschieben (auch per Ziehen), duplizieren, leere Seite, löschen, gewählte Seiten als eigene PDF extrahieren |
| Zusammenfügen | Weitere PDFs oder Bilder (PNG, JPG, WebP) hinten anfügen; Bilder werden zu PDF-Seiten |
| Speichern | Neue PDF mit allen Änderungen, Titel/Autor setzen, Text als .txt; optional „Abdecken“ endgültig (Seite wird als Bild gespeichert) |

Kürzel: V Auswählen, T Text, D Datum, K Haken, X Kreuz, H Markieren, P Zeichnen, R Rahmen, A Abdecken, U Unterschrift, B Bild,
Strg+Z/Y, Strg+S, Strg+O, Strg+F, Strg +/−, Pfeiltasten verschieben die Auswahl.

## Technik

- `app.js` – die ganze Logik (Anzeige mit pdf.js, Schreiben mit pdf-lib). Anmerkungen liegen in PDF-Koordinaten und werden erst beim Speichern in die Datei gezeichnet.
- `desktop/` – Windows-App (Electron 33): `main.js` lädt die Web-App über ein eigenes Protokoll, `after-pack.js` setzt Symbol und Version der .exe.
- `sw.js`, `manifest.webmanifest`, `icons/` – Installierbarkeit und Offline-Betrieb auf iPhone, iPad, Android und in Chrome/Edge.
- `vendor/` – pdf.js 4.10.38 (Apache-2.0) und pdf-lib 1.17.1 (MIT), lokal mitgeliefert, damit die App offline läuft.

Grenzen: Verschlüsselte PDFs lassen sich öffnen (mit Passwort), werden beim Speichern aber als Bild-Seiten neu aufgebaut.
Echte Texterkennung (OCR) für Scans ist nicht eingebaut.
