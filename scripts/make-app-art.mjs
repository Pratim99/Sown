/**
 * Draws the source artwork for the app icon and splash screen (the favicon's
 * well: a royal blue cup in a gold ring holding one cream bead, on the black
 * board) and saves it as PNGs in `assets/`, plus the installable website's
 * icons in `public/icons/`. `npm run app:art` then runs this
 * and @capacitor/assets, which cuts every size iOS, Android and the web app
 * manifest need from these files.
 *
 * The art is plain SVG, rendered by the Playwright Chromium already used by
 * the tests, so no image editor or extra image library is needed.
 *
 * Usage: node scripts/make-app-art.mjs
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Board black, gold, royal blue and bead cream (the same values as src/styles/main.css). */
const NIGHT = '#0b0a09';
const RAISED = '#1d1b19';
const GOLD = '#e2b65a';
const GOLD_HI = '#f5d58e';
const ROYAL = '#3a63e0';
const ROYAL_DEEP = '#142a6c';
const BEAD = '#f4ecd9';

/**
 * The well, drawn in a 100 x 100 box centred on (50, 50) at `scale` (1 fills
 * about two thirds of the box): a gold ring, a blue cup shaded towards its
 * rim, and a cream bead with a soft highlight.
 */
function well(scale) {
  const r = (n) => (n * scale).toFixed(2);
  return `
    <defs>
      <radialGradient id="cup" cx="50%" cy="45%" r="60%">
        <stop offset="0%" stop-color="${ROYAL}"/>
        <stop offset="100%" stop-color="${ROYAL_DEEP}"/>
      </radialGradient>
      <linearGradient id="ring" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${GOLD_HI}"/>
        <stop offset="100%" stop-color="${GOLD}"/>
      </linearGradient>
      <radialGradient id="bead" cx="40%" cy="35%" r="70%">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="45%" stop-color="${BEAD}"/>
        <stop offset="100%" stop-color="#c9bc9c"/>
      </radialGradient>
    </defs>
    <circle cx="50" cy="50" r="${r(33)}" fill="url(#cup)" stroke="url(#ring)" stroke-width="${r(5.5)}"/>
    <circle cx="50" cy="50" r="${r(13)}" fill="url(#bead)"/>`;
}

/** A full-bleed square SVG of `size` px: `background` (or transparent) under the well at `scale`. */
function art(size, scale, background) {
  const bg = background ? `<rect width="100" height="100" fill="${background}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">${bg}${well(scale)}</svg>`;
}

/** Plain background square for Android's adaptive icon back layer. */
function plain(size, colour) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100"><rect width="100" height="100" fill="${colour}"/></svg>`;
}

/**
 * The files to draw, relative to assets/: the sources @capacitor/assets reads
 * (see its README for the names and sizes), then the web app's own icons.
 */
const FILES = [
  // iOS and PWA icon: the OS rounds the corners itself.
  { name: 'icon-only.png', size: 1024, svg: art(1024, 1.15, RAISED) },
  // Android adaptive icon: the front layer must keep to the middle 66% (the launcher crops the rest).
  { name: 'icon-foreground.png', size: 1024, svg: art(1024, 0.8, null) },
  { name: 'icon-background.png', size: 1024, svg: plain(1024, RAISED) },
  // Splash screens: a small well in the middle of the night-black page.
  { name: 'splash.png', size: 2732, svg: art(2732, 0.35, NIGHT) },
  { name: 'splash-dark.png', size: 2732, svg: art(2732, 0.35, NIGHT) },
  // Installable website (public/manifest.webmanifest). "Maskable" icons may be cropped to a circle,
  // so their well keeps to the middle like Android's adaptive icon.
  { name: '../public/icons/icon-192.png', size: 192, svg: art(192, 1.15, RAISED) },
  { name: '../public/icons/icon-512.png', size: 512, svg: art(512, 1.15, RAISED) },
  { name: '../public/icons/maskable-512.png', size: 512, svg: art(512, 0.8, RAISED) },
  { name: '../public/icons/apple-touch-icon.png', size: 180, svg: art(180, 1.15, RAISED) },
];

/** Renders every file with headless Chromium and writes it under assets/ (or public/icons/). */
async function main() {
  const out = join(ROOT, 'assets');
  const browser = await chromium.launch();
  try {
    for (const file of FILES) {
      const page = await browser.newPage({ viewport: { width: file.size, height: file.size }, deviceScaleFactor: 1 });
      await page.setContent(`<html><body style="margin:0;background:transparent">${file.svg}</body></html>`);
      const path = join(out, file.name);
      mkdirSync(dirname(path), { recursive: true });
      await page.locator('svg').screenshot({ path, omitBackground: true });
      await page.close();
      console.log(`${path.slice(ROOT.length + 1)} (${file.size} px)`);
    }
  } finally {
    await browser.close();
  }
}

await main();
