/**
 * End-to-end test against a real Supabase stack: accounts, the game server
 * function, row-level security, unrated casual games and live broadcasts.
 *
 * Skipped unless SUPABASE_TEST_URL and SUPABASE_TEST_ANON_KEY are set (CI sets
 * them, plus SUPABASE_TEST_REQUIRED so it can never skip silently). To run:
 *   npm run build:functions && npx supabase start
 *   SUPABASE_TEST_URL=http://127.0.0.1:54321 SUPABASE_TEST_ANON_KEY=<anon key> npx vitest run tests/online
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';
import { legalMoves } from '../../src/core';
import { RATE_LIMITS } from '../../server/game/rateLimit';
import { OnlineError, createSupabaseBackend, type OnlineBackend } from '../../src/online/backend';
import { replay, type OnlineGame } from '../../src/shared/protocol';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;

// In CI the stack is always started, so a missing setting must fail loudly instead of skipping.
if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY are missing.');
}

/** Creates a backend signed in as a brand-new account. */
async function newPlayer(name: string): Promise<OnlineBackend> {
  const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
  const tag = Math.random().toString(36).slice(2, 8);
  const needsConfirm = await backend.signUp(`${name}-${tag}@example.com`, 'correct-horse-9', `${name}_${tag}`);
  expect(needsConfirm).toBe(false);
  return backend;
}

/** Waits until `predicate` holds for a game seen by `seen`, or fails after `ms`. */
async function waitFor(seen: OnlineGame[], predicate: (g: OnlineGame) => boolean, ms = 5000): Promise<OnlineGame> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const hit = seen.find(predicate);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out waiting for a live update');
}

/** Expects `promise` to fail with an OnlineError carrying `code`. */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof OnlineError && e.code === code);
}

describe.skipIf(!url || !anonKey)('online play on Supabase', () => {
  const stops: (() => void)[] = [];
  afterAll(() => stops.forEach((s) => s()));

  it('plays, validates and broadcasts a casual game, and leaves ratings alone', async () => {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');
    const aliceId = alice.user()!.id;
    const bobId = bob.user()!.id;

    const created = await alice.send({ action: 'create', side: 0 });
    expect(created).toMatchObject({ status: 'waiting', dark: aliceId, light: null, move_count: 0 });

    const seenByAlice: OnlineGame[] = [];
    stops.push(alice.watch(created.id, (g) => seenByAlice.push(g)));
    await waitFor(seenByAlice, (g) => g.status === 'waiting');

    const joined = await bob.send({ action: 'join', code: created.code.toLowerCase() });
    expect(joined).toMatchObject({ status: 'active', dark: aliceId, light: bobId });
    await waitFor(seenByAlice, (g) => g.status === 'active');

    // Out of turn, illegal, and stale requests are all refused.
    const first = legalMoves(replay([]))[0];
    await expectCode(bob.send({ action: 'move', gameId: created.id, seq: 0, move: first }), 'forbidden');
    await expectCode(alice.send({ action: 'move', gameId: created.id, seq: 0, move: { kind: 'place', cell: 45 } }), 'illegal_move');
    await expectCode(alice.send({ action: 'move', gameId: created.id, seq: 3, move: first }), 'conflict');

    // Play three full turns, each player sending their own half-moves.
    let game = joined;
    for (let i = 0; i < 12; i++) {
      const state = replay(game.moves);
      const mover = state.toMove === 0 ? alice : bob;
      game = await mover.send({ action: 'move', gameId: game.id, seq: game.move_count, move: legalMoves(state)[0] });
    }
    expect(game.move_count).toBe(12);
    await waitFor(seenByAlice, (g) => g.move_count === 12);

    // Browsers cannot write games or ratings directly.
    const raw = createClient(url!, anonKey!);
    await raw.from('games').update({ status: 'finished' }).eq('id', game.id);
    expect((await alice.getGame(game.id))!.status).toBe('active');

    // A casual game is unrated: resigning ends it without touching ratings or records
    // (ranked matches are rated; see rankedMatch.integration.test.ts).
    const ended = await bob.send({ action: 'resign', gameId: game.id });
    expect(ended).toMatchObject({ status: 'finished', mode: 'casual', result: { winner: 0, reason: 'resign' }, rating_delta: null });
    const [a, b] = await alice.profiles([aliceId, bobId]).then((ps) => [ps.find((p) => p.id === aliceId)!, ps.find((p) => p.id === bobId)!]);
    expect(a).toMatchObject({ rating: 1200, wins: 0, games_played: 0 });
    expect(b).toMatchObject({ rating: 1200, losses: 0, games_played: 0 });

    // The leaderboard lists only players with rated results.
    const board = await alice.leaderboard(100);
    expect(board.map((p) => p.id)).not.toContain(aliceId);
    expect(await alice.myOpenGames(10)).toEqual([]);
  }, 30_000);

  it('lets a creator cancel an unjoined game and rejects a third player', async () => {
    const carol = await newPlayer('carol');
    const dave = await newPlayer('dave');
    const erin = await newPlayer('erin');

    const waiting = await carol.send({ action: 'create', side: 1 });
    await expectCode(dave.send({ action: 'cancel', gameId: waiting.id }), 'forbidden');
    expect(await carol.send({ action: 'cancel', gameId: waiting.id })).toMatchObject({ status: 'aborted' });

    const g = await carol.send({ action: 'create', side: 1 });
    await dave.send({ action: 'join', code: g.code });
    await expectCode(erin.send({ action: 'join', code: g.code }), 'conflict');
    // Rejoining your own game is allowed (e.g. after a reload).
    expect((await dave.send({ action: 'join', code: g.code })).id).toBe(g.id);
    await expectCode(erin.send({ action: 'join', code: 'ZZZZZZ' }), 'not_found');
  }, 30_000);

  it('rate-limits join attempts per account in the database', async () => {
    const frank = await newPlayer('frank');
    const grace = await newPlayer('grace');
    // erin's test above used one join; frank starts from zero.
    for (let i = 0; i < RATE_LIMITS.join.limit; i++) {
      await expectCode(frank.send({ action: 'join', code: 'ZZZZZZ' }), 'not_found');
    }
    await expectCode(frank.send({ action: 'join', code: 'ZZZZZZ' }), 'rate_limited');
    // The limit is per account: grace is unaffected, and frank may still create games.
    await expectCode(grace.send({ action: 'join', code: 'ZZZZZZ' }), 'not_found');
    expect((await frank.send({ action: 'create', side: 0 })).status).toBe('waiting');
  }, 60_000);

  it('keeps the rate-limit counters away from browsers', async () => {
    const heidi = await newPlayer('heidi');
    await heidi.send({ action: 'create', side: 0 });
    const raw = createClient(url!, anonKey!);
    const rpc = await raw.rpc('hit_rate_limit', { p_user: heidi.user()!.id, p_bucket: 'request', p_limit: 1, p_window_seconds: 60 });
    expect(rpc.error).not.toBeNull();
    const read = await raw.from('rate_limits').select('*');
    expect(read.error ?? read.data).toSatisfy((r: unknown) => r !== null && (!Array.isArray(r) || r.length === 0));
  }, 30_000);
});
