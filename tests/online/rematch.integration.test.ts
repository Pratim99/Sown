/**
 * Rematches and game history on a real Supabase stack: an offer reaches the
 * opponent through the finished game's live update and their lobby, only
 * they can accept it, declining closes it, a ranked rematch starts a new
 * match, browsers cannot create offers themselves, and a player can read
 * back their finished games and a match's games. Needs the same settings as
 * turnClock.integration.test.ts.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { OnlineError, createSupabaseBackend, type OnlineBackend } from '../../src/online/backend';
import type { OnlineGame } from '../../src/online/protocol';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;

if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY are missing.');
}

/** Creates a backend signed in as a brand-new account. */
async function newPlayer(name: string): Promise<OnlineBackend> {
  const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
  const tag = Math.random().toString(36).slice(2, 8);
  expect(await backend.signUp(`${name}-${tag}@example.com`, 'correct-horse-9', `${name}_${tag}`)).toBe(false);
  return backend;
}

/** Expects `promise` to fail with an OnlineError carrying `code`. */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof OnlineError && e.code === code);
}

/** Polls until `check` returns a value, or fails after `ms`. */
async function eventually<T>(check: () => T | undefined | null, ms = 5000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const value = check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out');
}

/** `a` creates a game (as Dark) of `mode`, `b` joins, then `loser` resigns it (the whole match if ranked). */
async function playOut(a: OnlineBackend, b: OnlineBackend, mode: 'casual' | 'ranked', loser: OnlineBackend): Promise<OnlineGame> {
  const created = await a.send({ action: 'create', side: 0, mode });
  const game = await b.send({ action: 'join', code: created.code });
  return loser.send({ action: 'resign', gameId: game.id, match: mode === 'ranked' ? true : undefined });
}

describe.skipIf(!url || !anonKey)('rematches and history on Supabase', () => {
  it('offers a rematch live, lets only the opponent accept it, and swaps colours', async () => {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');
    const carol = await newPlayer('carol');
    const aliceId = alice.user()!.id;
    const bobId = bob.user()!.id;
    const over = await playOut(alice, bob, 'casual', bob);

    // Alice is still looking at the finished game when Bob offers a rematch.
    const seen: OnlineGame[] = [];
    const stop = alice.watch(over.id, (g) => seen.push(g));
    await new Promise((r) => setTimeout(r, 1500));
    const offer = await bob.send({ action: 'rematch', gameId: over.id });
    expect(offer).toMatchObject({ status: 'waiting', created_by: bobId, invited: aliceId, dark: bobId, light: null, rematch_of: over.id });
    const update = await eventually(() => seen.find((g) => g.rematch_game === offer.id));
    stop();
    expect(update.status).toBe('finished');
    // Her lobby lists it too.
    expect((await alice.myOpenGames(10)).map((g) => g.id)).toContain(offer.id);

    await expectCode(carol.send({ action: 'accept', gameId: offer.id }), 'forbidden');
    await expectCode(carol.send({ action: 'cancel', gameId: offer.id }), 'forbidden');
    const started = await alice.send({ action: 'accept', gameId: offer.id });
    expect(started).toMatchObject({ status: 'active', dark: bobId, light: aliceId });
  }, 60_000);

  it('accepts the first offer when both ask, and closes an offer that is declined', async () => {
    const dan = await newPlayer('dan');
    const eve = await newPlayer('eve');
    const first = await playOut(dan, eve, 'casual', eve);
    const offer = await dan.send({ action: 'rematch', gameId: first.id });
    const both = await eve.send({ action: 'rematch', gameId: first.id });
    expect(both).toMatchObject({ id: offer.id, status: 'active' });

    const second = await playOut(dan, eve, 'casual', dan);
    const offer2 = await eve.send({ action: 'rematch', gameId: second.id });
    expect((await dan.send({ action: 'cancel', gameId: offer2.id })).status).toBe('aborted');
    await expectCode(dan.send({ action: 'accept', gameId: offer2.id }), 'conflict');
    await expectCode(dan.send({ action: 'rematch', gameId: second.id }), 'conflict');
  }, 60_000);

  it('starts a new ranked match from a finished one, and reads back the history', async () => {
    const fay = await newPlayer('fay');
    const gus = await newPlayer('gus');
    const fayId = fay.user()!.id;
    const last = await playOut(fay, gus, 'ranked', gus);
    const firstMatch = last.match_id!;
    const offer = await gus.send({ action: 'rematch', gameId: last.id });
    expect(offer.mode).toBe('ranked');
    const started = await fay.send({ action: 'accept', gameId: offer.id });
    expect(started).toMatchObject({ status: 'active', match_game: 1 });
    expect(started.match_id).not.toBe(firstMatch);
    expect(await fay.getMatch(started.match_id!)).toMatchObject({ player_a: gus.user()!.id, player_b: fayId, status: 'active' });

    // History: Fay's finished games, the match's games and the match rows are readable.
    const finished = await fay.myFinishedGames(10);
    expect(finished.map((g) => g.id)).toContain(last.id);
    expect(finished.every((g) => g.status === 'finished' && (g.dark === fayId || g.light === fayId))).toBe(true);
    expect((await fay.matchGames(firstMatch)).map((g) => g.match_game)).toEqual([1]);
    expect(await fay.getMatches([firstMatch])).toMatchObject([{ id: firstMatch, status: 'finished', result: { winner: 'a' } }]);
  }, 60_000);

  it('keeps offers in the game function\'s hands', async () => {
    const hal = await newPlayer('hal');
    const ivy = await newPlayer('ivy');
    const over = await playOut(hal, ivy, 'casual', ivy);
    const raw = createClient(url!, anonKey!);
    const rpc = await raw.rpc('offer_rematch', { p_old: over.id, p_offer: {} });
    expect(rpc.error).not.toBeNull();
    await raw.from('games').update({ rematch_game: over.id }).eq('id', over.id);
    expect((await hal.getGame(over.id))!.rematch_game).toBeNull();
  }, 30_000);
});
