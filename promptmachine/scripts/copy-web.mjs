// Kopiert den statischen Export (out/) nach web/, damit GitHub Pages ihn ausliefert.
import fs from 'node:fs';

fs.rmSync('web', { recursive: true, force: true });
fs.cpSync('out', 'web', { recursive: true });
console.log('web/ aktualisiert');
