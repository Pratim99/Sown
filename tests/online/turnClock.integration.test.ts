/**
 * The chess clocks on a real Supabase stack: the database charges a turn's
 * time and adds the increment when a sow ends it, browsers can read the
 * clocks, and a run-out clock ends the game on time (unrated, since casual
 * games are). Needs the same settings as security.integration.test.ts
 * (including SUPABASE_TEST_SERVICE_KEY, used to move a game's clock back
 * instead of waiting for it).
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { legalMoves } from '../../src/core';
import { OnlineError, createSupabaseBackend, type OnlineBackend } from '../../src/online/backend';
import { replay } from '../../src/shared/protocol';
import { CLOCK_GRACE_SECONDS, TIME_CONTROLS } from '../../src/shared/turnClock';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;
const serviceKey = import.meta.env.SUPABASE_TEST_SERVICE_KEY as string | undefined;

if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey || !serviceKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY / SUPABASE_TEST_SERVICE_KEY are missing.');
}

const CASUAL = TIME_CONTROLS.casual;

/** Creates a backend signed in as a brand-new account. */
async function newPlayer(name: string): Promise<OnlineBackend> {
  const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
  const tag = Math.random().toString(36).slice(2, 8);
  expect(await backend.signUp(`${name}-${tag}@example.com`, 'correct-horse-9', `${name}_${tag}`)).toBe(false);
  return backend;
}

/** A service-role client, used only to move a game's clock back in time. */
function admin() {
  return createClient(url!, serviceKey!, { auth: { persistSession: false } });
}

/** Moves game `id`'s current turn start `ms` into the past, as if that much time had passed. */
async function windBack(id: string, startedAt: string, ms: number): Promise<void> {
  const past = new Date(Date.parse(startedAt) - ms).toISOString();
  expect((await admin().from('games').update({ turn_started_at: past }).eq('id', id)).error).toBeNull();
}

describe.skipIf(!url || !anonKey || !serviceKey)('online game clocks', () => {
  it('charges each turn, adds the increment, and ends a run-out game on time', async () => {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');
    const created = await alice.send({ action: 'create', side: 0 });
    expect(created).toMatchObject({ mode: 'casual', clock_ms: [CASUAL.baseMs, CASUAL.baseMs], increment_ms: CASUAL.incrementMs });
    let game = await bob.send({ action: 'join', code: created.code });
    const started = game.turn_started_at;
    expect(Date.parse(started)).toBeGreaterThan(Date.now() - 60_000);

    // Too early to claim.
    await expect(bob.send({ action: 'timeout', gameId: game.id }))
      .rejects.toSatisfy((e: unknown) => e instanceof OnlineError && e.code === 'conflict');

    // Alice "thinks" for 2 minutes (the database sees the turn start 2 minutes ago), then plays.
    await windBack(game.id, started, 120_000);
    game = await alice.send({ action: 'move', gameId: game.id, seq: 0, move: legalMoves(replay(game.moves))[0] });
    expect(game.clock_ms).toEqual([CASUAL.baseMs, CASUAL.baseMs]);
    game = await alice.send({ action: 'move', gameId: game.id, seq: 1, move: legalMoves(replay(game.moves))[0] });
    // 2 minutes and the request time come off, 10 seconds go back on.
    const charged = CASUAL.baseMs - game.clock_ms[0] + CASUAL.incrementMs;
    expect(charged).toBeGreaterThanOrEqual(120_000);
    expect(charged).toBeLessThan(125_000);
    expect(game.clock_ms[1]).toBe(CASUAL.baseMs);
    expect(Date.parse(game.turn_started_at)).toBeGreaterThan(Date.parse(started));
    // Browsers read the clocks from the table like any other column.
    expect((await alice.getGame(game.id))!).toMatchObject({ turn_started_at: game.turn_started_at, clock_ms: game.clock_ms });

    // Bob (Light) is to move; wind his clock back past his whole bank.
    await windBack(game.id, game.turn_started_at, CASUAL.baseMs + (CLOCK_GRACE_SECONDS + 5) * 1000);

    // His late move is refused and loses on time. Casual games are unrated.
    await expect(bob.send({ action: 'move', gameId: game.id, seq: 2, move: legalMoves(replay(game.moves))[0] }))
      .rejects.toSatisfy((e: unknown) => e instanceof OnlineError && e.code === 'conflict');
    const ended = (await alice.getGame(game.id))!;
    expect(ended).toMatchObject({ status: 'finished', move_count: 2, result: { winner: 0, reason: 'timeout' }, rating_delta: null });
    const [a] = await alice.profiles([alice.user()!.id]);
    expect(a).toMatchObject({ rating: 1200, games_played: 0 });
  }, 30_000);

  it('lets the waiting player end the game once the clock runs out, and not a moment before', async () => {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');
    const created = await alice.send({ action: 'create', side: 0 });
    const game = await bob.send({ action: 'join', code: created.code });
    // A minute short of the bank: still Alice's to play.
    await windBack(game.id, game.turn_started_at, CASUAL.baseMs - 60_000);
    await expect(bob.send({ action: 'timeout', gameId: game.id }))
      .rejects.toSatisfy((e: unknown) => e instanceof OnlineError && e.code === 'conflict');
    await windBack(game.id, game.turn_started_at, CASUAL.baseMs + (CLOCK_GRACE_SECONDS + 5) * 1000);
    const ended = await bob.send({ action: 'timeout', gameId: game.id });
    expect(ended).toMatchObject({ status: 'finished', result: { winner: 1, reason: 'timeout' } });
  }, 30_000);
});
