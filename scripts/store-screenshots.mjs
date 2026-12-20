/**
 * Makes the App Store and Google Play screenshots, plus Play's feature
 * graphic, from the real game: it builds nothing itself, but serves the
 * built `dist/` (run `npm run build` first; `npm run store:screenshots`
 * does both), plays the same mid-game position on every device size, and
 * photographs it.
 *
 * Output: store/screenshots/<device>/<n>-<shot>.png, at the exact pixel
 * sizes the stores accept:
 *   iphone-6.9   1320 x 2868  (App Store, required iPhone size)
 *   ipad-13      2064 x 2752  (App Store, required because the app runs on iPad)
 *   android      1080 x 1920  (Google Play phone; sides may differ at most 2x)
 *   feature-graphic.png 1024 x 500 (Google Play, required)
 *
 * The position comes from two-player mode, replaying an opening the game's
 * own computer player chose (see planOpening).
 *
 * Usage: node scripts/store-screenshots.mjs
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { preview } from 'vite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'store', 'screenshots');

/** Device sizes in CSS pixels and the scale that gives the stores' exact pixel sizes. */
const DEVICES = [
  { name: 'iphone-6.9', width: 440, height: 956, scale: 3, touch: true },
  { name: 'ipad-13', width: 1032, height: 1376, scale: 2, touch: true },
  { name: 'android', width: 360, height: 640, scale: 3, touch: true },
];

/** Turns (one place + one sow each) played before the photos. */
const TURNS = 30;

/**
 * Plans a realistic opening: the game's own "medium" computer plays both
 * sides for TURNS turns with a fixed seed, so every run (and every device)
 * shows the same position. The rules engine and search are TypeScript, so
 * they are bundled in memory with esbuild and imported from a data: URL.
 * Returns each turn as the cells to click and the direction's index in
 * DIRECTIONS (the board's arrows carry that index as data-dir).
 */
async function planOpening() {
  const entry = `
    import { newGame, applyMove, isOver } from './src/core/rules';
    import { planTurn } from './src/ai/search';
    import { DIRECTIONS } from './src/core/board';
    export function opening(turns) {
      let state = newGame();
      const out = [];
      for (let i = 0; i < turns && !isOver(state); i++) {
        const plan = planTurn(state, 'medium', { seed: 20261220 + i, timeMs: 400 });
        if (plan.place) state = applyMove(state, plan.place);
        state = applyMove(state, plan.sow);
        const dir = DIRECTIONS.findIndex(([r, c]) => r === plan.sow.dir[0] && c === plan.sow.dir[1]);
        out.push({ place: plan.place?.cell ?? null, from: plan.sow.from, dir });
      }
      return out;
    }`;
  const result = await build({
    stdin: { contents: entry, resolveDir: ROOT, loader: 'ts' },
    bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'warning',
  });
  const code = Buffer.from(result.outputFiles[0].contents).toString('base64');
  const { opening } = await import(`data:text/javascript;base64,${code}`);
  return opening(TURNS);
}

/** Replays `turns` by clicking the board: the ring cell to place on, the cell to sow from, the direction. */
async function playOpening(page, turns) {
  for (const turn of turns) {
    if (turn.place !== null) {
      await page.locator(`rect.hit[data-cell="${turn.place}"]`).click();
      await page.waitForTimeout(250);
    }
    await page.locator(`rect.hit[data-cell="${turn.from}"]`).click();
    await page.waitForTimeout(150);
    await page.locator(`[data-dir="${turn.dir}"]`).click();
    await page.waitForTimeout(900); // let the sowing animation finish
  }
}

/** Opens the game fresh in two-player mode on the flat board. */
async function openGame(page, base) {
  await page.goto(base);
  await page.getByRole('button', { name: '2 players' }).click();
  await page.getByRole('button', { name: 'Simple', exact: true }).click();
}

/** Saves a screenshot of the visible screen as `name` for `device`. */
async function shot(page, device, name) {
  const dir = join(OUT, device.name);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
  console.log(`store/screenshots/${device.name}/${name}.png`);
}

/** Photographs one device: 3D tilted, 3D from the top, the flat board, and the rules. */
async function photograph(browser, base, device, turns) {
  const context = await browser.newContext({
    viewport: { width: device.width, height: device.height },
    deviceScaleFactor: device.scale,
    hasTouch: device.touch,
    isMobile: device.name !== 'ipad-13',
  });
  const page = await context.newPage();
  await openGame(page, base);
  await playOpening(page, turns);
  await page.evaluate(() => window.scrollTo(0, 0));

  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.locator('canvas').first().waitFor();
  await page.waitForTimeout(2500); // the 3D board loads and settles
  const view = page.getByRole('button', { name: /Tilted view|Top view/ });
  if ((await view.textContent()) === 'Tilted view') await view.click();
  await page.waitForTimeout(1200);
  await shot(page, device, '1-board-3d');

  await page.getByRole('button', { name: 'Top view' }).click();
  await page.waitForTimeout(1200);
  await shot(page, device, '2-board-top');

  await page.getByRole('button', { name: 'Simple', exact: true }).click();
  await page.waitForTimeout(600);
  await shot(page, device, '3-board-simple');

  await page.getByText('How to play', { exact: true }).click();
  await page.getByText('How to play', { exact: true }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot(page, device, '4-how-to-play');
  await context.close();
}

/** Draws Google Play's feature graphic: the well and the name on the black board. */
async function featureGraphic(browser) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
  await page.setContent(`
    <body style="margin:0;width:1024px;height:500px;display:flex;align-items:center;justify-content:center;gap:56px;
      background:radial-gradient(ellipse 70% 80% at 30% 50%, rgb(226 182 90 / 0.12), transparent 70%), #0b0a09;
      font-family:'Palatino Linotype',Palatino,Georgia,serif">
      <svg width="260" height="260" viewBox="0 0 100 100">
        <defs>
          <radialGradient id="cup" cx="50%" cy="45%" r="60%"><stop offset="0%" stop-color="#3a63e0"/><stop offset="100%" stop-color="#142a6c"/></radialGradient>
          <linearGradient id="ring" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f5d58e"/><stop offset="100%" stop-color="#e2b65a"/></linearGradient>
          <radialGradient id="bead" cx="40%" cy="35%" r="70%"><stop offset="0%" stop-color="#fff"/><stop offset="45%" stop-color="#f4ecd9"/><stop offset="100%" stop-color="#c9bc9c"/></radialGradient>
        </defs>
        <circle cx="50" cy="50" r="42" fill="url(#cup)" stroke="url(#ring)" stroke-width="7"/>
        <circle cx="50" cy="50" r="16" fill="url(#bead)"/>
      </svg>
      <div>
        <div style="font-size:120px;line-height:1;color:#f5d58e;letter-spacing:2px">Sown</div>
        <div style="margin-top:18px;font-size:32px;color:#d8d2c7">Sow the line, hold the wells</div>
      </div>
    </body>`);
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, 'feature-graphic.png') });
  console.log('store/screenshots/feature-graphic.png');
  await page.close();
}

/** Serves dist/, photographs every device, and draws the feature graphic. */
async function main() {
  const server = await preview({ root: ROOT, preview: { port: 4173, strictPort: false }, logLevel: 'warn' });
  const base = server.resolvedUrls.local[0];
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const turns = await planOpening();
    for (const device of DEVICES) await photograph(browser, base, device, turns);
    await featureGraphic(browser);
  } finally {
    await browser.close();
    await server.close();
  }
}

await main();
