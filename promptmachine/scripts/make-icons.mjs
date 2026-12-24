// Erzeugt die App-Symbole (public/icon-*.png) aus dem Funken-Logo der App.
// Nur nötig, wenn sich das Logo ändert: node scripts/make-icons.mjs
import sharp from 'sharp';

const BLUE = '#386ED1';
const SPARKLES = `
  <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>
  <path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/>`;

// scale: Anteil der Fläche, den das Logo einnimmt; rounded: abgerundete Ecken oder volle Fläche
const svg = (size, scale, rounded) => {
  const iconSize = size * scale;
  const offset = (size - iconSize) / 2;
  const radius = rounded ? size * 0.22 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <rect width="${size}" height="${size}" rx="${radius}" fill="${BLUE}"/>
    <g transform="translate(${offset} ${offset}) scale(${iconSize / 24})"
       fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${SPARKLES}</g>
  </svg>`;
};

const icons = [
  { file: 'public/icon-192.png', size: 192, scale: 0.62, rounded: true },
  { file: 'public/icon-512.png', size: 512, scale: 0.62, rounded: true },
  // "maskable": Android schneidet das Symbol selbst zu (Kreis, Tropfen …), daher volle Fläche und kleineres Logo
  { file: 'public/icon-maskable-512.png', size: 512, scale: 0.5, rounded: false },
];

for (const { file, size, scale, rounded } of icons) {
  await sharp(Buffer.from(svg(size, scale, rounded))).png().toFile(file);
  console.log('erstellt', file);
}
