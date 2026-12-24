# Promptmachine

Prompts in verschachtelten Tabs sammeln und ordnen – als Web-App, die du auf dem Handy installieren kannst.

**Zur App:** https://notronexus.github.io/apps/promptmachine/

## Deine Daten

- Alles wird nur im Browser deines Geräts gespeichert. Nichts wird ins Internet geschickt, niemand sonst hat Zugriff.
- Die Daten bleiben erhalten, wenn du die App schließt oder das Handy neu startest.
- Weg sind sie nur, wenn du die Website-Daten im Browser löschst. Darum: **Einstellungen → Backup speichern**. Die App erinnert dich, wenn dein letztes Backup älter als 14 Tage ist.
- Mit **Backup laden** holst du ein Backup zurück, auch auf einem neuen Gerät.

## Auf dem Android-Handy installieren

1. Den Link oben in Chrome öffnen.
2. Menü (⋮) → **App installieren** bzw. **Zum Startbildschirm hinzufügen**.
3. Die App startet danach vom Startbildschirm, auch ohne Internet.

## Entwickeln

```
npm install
npm run dev          # http://localhost:9002
npm run build:web    # baut die Webseite nach web/ (für GitHub Pages)
```

`web/` ist die fertige Webseite und gehört mit ins Repository. Nach jeder Änderung `npm run build:web` ausführen und `web/` mit committen.
