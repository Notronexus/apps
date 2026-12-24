// Kopiert den statischen Export (out/) nach web/, damit GitHub Pages ihn ausliefert,
// und erzeugt web/sw.js mit der Liste aller Dateien für den Offline-Betrieb.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

fs.rmSync('web', { recursive: true, force: true });
fs.cpSync('out', 'web', { recursive: true });

// Alle Dateien, die die App zum Starten braucht (die .txt-Dateien sind nur für Next.js-Navigation).
const listFiles = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });

const files = listFiles('web')
  .map((file) => path.relative('web', file).split(path.sep).join('/'))
  .filter((file) => !file.endsWith('.txt') && !file.startsWith('404') && file !== 'sw.js')
  .sort();

// Version = Prüfsumme über alle Dateiinhalte: ändert sich bei jeder echten Änderung, sonst nicht.
const hash = crypto.createHash('sha256');
for (const file of files) hash.update(file).update(fs.readFileSync(path.join('web', file)));
const version = hash.digest('hex').slice(0, 12);

const precache = ['./', ...files.filter((file) => file !== 'index.html')];
const sw = fs.readFileSync('scripts/sw-template.js', 'utf8')
  .replace('__VERSION__', version)
  .replace('__PRECACHE__', JSON.stringify(precache, null, 2));
fs.writeFileSync('web/sw.js', sw);

console.log(`web/ aktualisiert: ${files.length} Dateien, Version ${version}`);
