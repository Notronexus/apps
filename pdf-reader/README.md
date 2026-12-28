# PDF-Reader

PDFs lesen, kopieren, bearbeiten, speichern und von Englisch auf Deutsch übersetzen. Alles läuft im Browser, die PDFs verlassen das Gerät nicht.

**Zur App:** https://notronexus.github.io/apps/pdf-reader/

## Installieren

- **PC (Chrome oder Edge):** Link öffnen → „Als Programm installieren“. Danach in Windows bei einer PDF: Rechtsklick → Öffnen mit → PDF-Reader.
- **Android (Chrome):** Link öffnen → Menü → App installieren. Danach lassen sich PDFs über „Teilen“ an den PDF-Reader schicken.

## Übersetzung

Nutzt den eingebauten Übersetzer des Browsers (Translator API): Chrome ab 138 und Edge ab 148 am PC, Chrome für Android ab 161 auf unterstützten Geräten. Beim ersten Mal wird das Sprachpaket geladen, danach geht es offline. Gescannte Seiten ohne Textebene werden nicht erkannt.

## Aufbau

| Datei | Zweck |
| --- | --- |
| `engine.js` | PDF-Funktionen auf Basis von MuPDF: Darstellung, Text ersetzen, Anmerkungen, Formulare, Seiten |
| `worker.js` | führt `engine.js` im Hintergrund aus |
| `app.js`, `index.html`, `style.css` | Oberfläche |
| `sw.js` | Offline-Betrieb; nach jeder Änderung die Versionsnummer `V` erhöhen |
| `lib/` | MuPDF.js 1.28.6 |

## Lizenz

Copyright (c) 2026 Notronexus. Lizenz: AGPL-3.0, voller Text in [LICENSE](LICENSE).

MuPDF.js steht unter der AGPL-3.0 (`lib/LICENSE-MuPDF-AGPL.txt`). Der PDF-Reader steht deshalb ebenfalls unter der AGPL-3.0: Der Quelltext muss öffentlich bleiben.
