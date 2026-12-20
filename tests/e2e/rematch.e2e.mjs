/**
 * Browser end-to-end test of rematches and reviewing finished games: two
 * browsers (two accounts) play a casual game, step through it afterwards,
 * one offers a rematch and the other accepts it from the live card, and
 * the finished game is listed under "Recent games" in the lobby. Real UI,
 * real Supabase stack, real game server function; nothing is mocked.
 *
 * Needs: the local stack running (`npx supabase start`, after
 * `npm run build:functions`) and the dev server started with the stack's URL
 * and key in .env.local (`npm run dev`). Then:
 *   npm run test:e2e:rematch         (E2E_BASE_URL defaults to http://localhost:5173/)
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:5173/';
const tag = Math.random().toString(36).slice(2, 7);
const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const pageErrors = [];

/** Opens a fresh browser context (separate storage = separate account) using the flat board. */
async function newPlayer(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(() => localStorage.setItem('sown.board', 'flat'));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(`${name}: ${m.text()}`); });
  return page;
}

/** Creates an account through the sign-up form. */
async function signUp(page, name) {
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.fill('input[name=email]', `${name}-${tag}@example.com`);
  await page.fill('input[name=password]', 'correct-horse-9');
  await page.fill('input[name=username]', `${name}_${tag}`);
  await page.getByRole('button', { name: 'Create account' }).click();
}

/** The move-log lines shown in the panel. */
async function moveLog(page) {
  return page.locator('ol li').filter({ hasText: /^\d+\. / }).allTextContents();
}

/** Plays one full turn (place, then sow) by clicking the first highlighted cells. */
async function playTurn(page) {
  await page.locator('rect.hit.clickable').first().click({ timeout: 10_000 }); // place on the ring
  await page.waitForTimeout(600);
  await page.locator('rect.hit.clickable').first().click({ timeout: 10_000 }); // pick a sow origin
  await page.locator('[data-dir]').first().click();                            // pick a direction
  await page.waitForTimeout(900);
}

try {
  // Cora starts a casual game as Dark and invites Dee.
  const cora = await newPlayer('cora');
  await cora.goto(BASE);
  await cora.getByRole('button', { name: 'Sign in to play online' }).click();
  await signUp(cora, 'cora');
  await cora.getByLabel('Game type').selectOption('casual');
  await cora.getByRole('button', { name: 'New game', exact: true }).click();
  const invite = await cora.getByLabel('Invite link').inputValue();
  const dee = await newPlayer('dee');
  await dee.goto(invite);
  await signUp(dee, 'dee');
  await cora.getByRole('button', { name: 'Resign' }).waitFor();

  // One turn each (4 half-moves), then Dee resigns.
  await playTurn(cora);
  await dee.getByText(/^Your turn · /).waitFor();
  await playTurn(dee);
  await cora.getByText(/^Your turn · /).waitFor();
  await dee.getByRole('button', { name: 'Resign' }).click();
  await dee.getByRole('button', { name: 'Confirm resign' }).click();
  await cora.getByRole('heading', { name: 'You win' }).waitFor();
  await cora.getByRole('button', { name: 'View board' }).click();

  // Cora steps back through the game and forward again.
  await cora.getByText('Move 4 of 4').waitFor();
  await cora.getByRole('button', { name: 'Previous move' }).click();
  await cora.getByText('Move 3 of 4').waitFor();
  await cora.getByRole('button', { name: 'First move' }).click();
  await cora.getByText('Move 0 of 4').waitFor();
  assert.equal(await moveLog(cora).then((l) => l.length), 0, 'no moves on the board at the start');
  await cora.getByRole('button', { name: 'Last move' }).click();
  await cora.getByText('Move 4 of 4').waitFor();
  assert.equal(await moveLog(cora).then((l) => l.length), 2, 'both turns back on the board');

  // Cora offers a rematch; Dee, still on the finished game, sees it live and accepts.
  await cora.getByRole('button', { name: 'Rematch' }).click();
  await cora.getByText(`You offered dee_${tag} a rematch: you play Light. It starts when they accept.`).waitFor();
  await dee.getByRole('button', { name: 'View board' }).click();
  await dee.getByText(`cora_${tag} offers a rematch: you play Dark.`).waitFor();
  await dee.getByRole('button', { name: 'Accept' }).click();

  // Both land in the new game, colours swapped: Dee is Dark and moves first.
  await dee.getByText(/^Your turn · /).waitFor();
  await cora.getByText(/^Dark's turn · /).waitFor();
  assert.equal(await cora.locator('rect.hit.clickable').count(), 0, 'Cora is Light now and waits');

  // The first game is under "Recent games" in Cora's lobby, and opens for review.
  await cora.getByRole('button', { name: 'Lobby' }).click();
  await cora.getByText('Recent games').waitFor();
  await cora.getByText(new RegExp(`^Casual vs dee_${tag} · won · `)).waitFor();
  await cora.getByText(`Casual vs dee_${tag} · your turn`).or(cora.getByText(`Casual vs dee_${tag} · their turn`)).waitFor();
  await cora.getByRole('button', { name: 'Review' }).click();
  await cora.getByText('Move 4 of 4').waitFor();
  await cora.getByRole('button', { name: 'Open rematch' }).waitFor();

  assert.deepEqual(pageErrors, [], 'no errors in either browser console');
  console.log('rematch e2e: passed');
} finally {
  await browser.close();
}
