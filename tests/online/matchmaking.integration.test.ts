/**
 * Matchmaking on a real Supabase stack: the queue tables and functions, the
 * game server function, row-level security and the private Realtime queue
 * channel, all as deployed. Nothing is mocked; the only shortcut is a
 * service-role client that moves timestamps back to stand in for waiting,
 * and that sets ratings.
 *
 * Needs SUPABASE_TEST_URL, SUPABASE_TEST_ANON_KEY and SUPABASE_TEST_SERVICE_KEY
 * (see supabase.integration.test.ts). Clears the queue before each test, so
 * do not run it against a project with real players.
 */
import { createClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { legalMoves } from '../../src/core';
import { OnlineError, createSupabaseBackend, type OnlineBackend, type SeekReply } from '../../src/online/backend';
import { STALE_AFTER_MS } from '../../src/shared/matchmaking';
import { replay, type OnlineGame } from '../../src/shared/protocol';
import { TIME_CONTROLS } from '../../src/shared/turnClock';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;
const serviceKey = import.meta.env.SUPABASE_TEST_SERVICE_KEY as string | undefined;

if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey || !serviceKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY / SUPABASE_TEST_SERVICE_KEY are missing.');
}

const PASSWORD = 'correct-horse-9';

/** A signed-in test player: their backend, account id and email. */
interface Player {
  backend: OnlineBackend;
  id: string;
  email: string;
}

/** Creates a backend signed in as a brand-new account. */
async function newPlayer(name: string): Promise<Player> {
  const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
  const tag = Math.random().toString(36).slice(2, 8);
  const email = `${name}-${tag}@example.com`;
  expect(await backend.signUp(email, PASSWORD, `${name}_${tag}`)).toBe(false);
  return { backend, id: backend.user()!.id, email };
}

/** The game in `reply`, failing the test if the player is still waiting. */
function gameOf(reply: SeekReply): OnlineGame {
  if (!('game' in reply)) throw new Error(`expected a game, got ${JSON.stringify(reply)}`);
  return reply.game;
}

/** Expects `promise` to fail with an OnlineError carrying `code`. */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof OnlineError && e.code === code);
}

/** Waits until `check` returns a value, or fails after `ms`. */
async function waitFor<T>(check: () => T | undefined, ms = 5000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const v = check();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out');
}

describe.skipIf(!url || !anonKey || !serviceKey)('matchmaking on Supabase', () => {
  const admin = createClient(url ?? 'http://x', serviceKey ?? 'x', { auth: { persistSession: false } });

  /** Moves a queued player's joined_at (and, optionally, seen_at) back by the given milliseconds. */
  async function backdate(userId: string, joinedMs: number, seenMs = 0): Promise<void> {
    const { data } = await admin.from('match_queue').select('joined_at, seen_at').eq('user_id', userId).single();
    const row = data as { joined_at: string; seen_at: string };
    const { error } = await admin.from('match_queue').update({
      joined_at: new Date(Date.parse(row.joined_at) - joinedMs).toISOString(),
      seen_at: new Date(Date.parse(row.seen_at) - seenMs).toISOString(),
    }).eq('user_id', userId);
    expect(error).toBeNull();
  }

  /** The queue's rows, as the server sees them. */
  async function queueRows(): Promise<{ user_id: string; game_id: string | null }[]> {
    const { data, error } = await admin.from('match_queue').select('user_id, game_id');
    expect(error).toBeNull();
    return data ?? [];
  }

  beforeEach(async () => {
    expect((await admin.from('match_queue').delete().not('user_id', 'is', null)).error).toBeNull();
  });

  it('pairs two ranked players into a new match and tells the waiting one at once', async () => {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');

    expect(await alice.backend.seek('ranked')).toEqual({ seeking: { mode: 'ranked', rating: 1200, waitedMs: expect.any(Number), range: 100 } });
    const told: string[] = [];
    const stop = alice.backend.watchQueue((id) => told.push(id));
    await new Promise((r) => setTimeout(r, 1500));

    const game = gameOf(await bob.backend.seek('ranked'));
    expect(game).toMatchObject({
      status: 'active', mode: 'ranked', match_game: 1, move_count: 0, code: '',
      clock_ms: [TIME_CONTROLS.ranked.baseMs, TIME_CONTROLS.ranked.baseMs], increment_ms: TIME_CONTROLS.ranked.incrementMs,
    });
    expect(new Set([game.dark, game.light])).toEqual(new Set([alice.id, bob.id]));
    // Alice waited longer, so she is player A; her colour in game 1 was drawn at random.
    expect(await bob.backend.getMatch(game.match_id!)).toMatchObject({
      status: 'active', player_a: alice.id, player_b: bob.id, a_first_side: game.dark === alice.id ? 0 : 1, current_game: game.id,
    });

    // The live message names the game, and Alice's next check-in hands it over and clears the queue.
    expect(await waitFor(() => told[0])).toBe(game.id);
    stop();
    expect(gameOf(await alice.backend.seek('ranked')).id).toBe(game.id);
    expect(await queueRows()).toEqual([]);

    // It is a real game: Dark can move, and Light cannot move for Dark.
    const [darkPlayer, lightPlayer] = game.dark === alice.id ? [alice, bob] : [bob, alice];
    const firstMove = legalMoves(replay([]))[0];
    await expectCode(lightPlayer.backend.send({ action: 'move', gameId: game.id, seq: 0, move: firstMove }), 'forbidden');
    expect(await darkPlayer.backend.send({ action: 'move', gameId: game.id, seq: 0, move: firstMove })).toMatchObject({ move_count: 1 });

    // While the match is on, neither may look for another ranked match; casual is fine.
    await expectCode(alice.backend.seek('ranked'), 'conflict');
    expect(await alice.backend.seek('casual')).toMatchObject({ seeking: { mode: 'casual' } });
    expect(await alice.backend.unseek()).toEqual({ seeking: null });
  }, 30_000);

  it('pairs distant ratings only once both ranges have widened', async () => {
    const carol = await newPlayer('carol');
    const dave = await newPlayer('dave');
    expect((await admin.from('profiles').update({ rating: 1600 }).eq('id', dave.id)).error).toBeNull();

    await carol.backend.seek('ranked');
    expect(await dave.backend.seek('ranked')).toMatchObject({ seeking: { rating: 1600, range: 100 } });

    // 15 s in, each accepts 250 points: 400 apart is still too far.
    await backdate(carol.id, 15_000);
    await backdate(dave.id, 15_000);
    expect(await carol.backend.seek('ranked')).toMatchObject({ seeking: { range: 250 } });

    // 35 s in, each accepts 450: they are paired.
    await backdate(carol.id, 20_000);
    await backdate(dave.id, 20_000);
    const game = gameOf(await dave.backend.seek('ranked'));
    expect(new Set([game.dark, game.light])).toEqual(new Set([carol.id, dave.id]));
    expect(gameOf(await carol.backend.seek('ranked')).id).toBe(game.id);
  }, 30_000);

  it('pairs casual players regardless of rating, and leaves out players who went quiet or cancelled', async () => {
    const erin = await newPlayer('erin');
    const frank = await newPlayer('frank');
    const gina = await newPlayer('gina');
    expect((await admin.from('profiles').update({ rating: 2400 }).eq('id', gina.id)).error).toBeNull();

    // Erin stops checking in: Frank is not paired with her.
    await erin.backend.seek('casual');
    await backdate(erin.id, 0, STALE_AFTER_MS + 5_000);
    expect(await frank.backend.seek('casual')).toMatchObject({ seeking: { mode: 'casual', range: null } });

    // Frank cancels: Gina is not paired with him either.
    expect(await frank.backend.unseek()).toEqual({ seeking: null });
    expect(await gina.backend.seek('casual')).toMatchObject({ seeking: { mode: 'casual' } });

    // Erin comes back: she starts a fresh wait and is paired with Gina, 1200 points apart.
    const game = gameOf(await erin.backend.seek('casual'));
    expect(game).toMatchObject({ mode: 'casual', match_id: null, clock_ms: [TIME_CONTROLS.casual.baseMs, TIME_CONTROLS.casual.baseMs] });
    expect(new Set([game.dark, game.light])).toEqual(new Set([erin.id, gina.id]));
    expect((await queueRows()).map((r) => r.user_id)).toEqual([gina.id]);
  }, 30_000);

  it('never pairs an account with itself, even from two devices', async () => {
    const hal = await newPlayer('hal');
    const secondDevice = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    await secondDevice.signIn(hal.email, PASSWORD);
    for (let i = 0; i < 3; i++) {
      expect('seeking' in await hal.backend.seek('casual')).toBe(true);
      expect('seeking' in await secondDevice.seek('casual')).toBe(true);
    }
    expect(await queueRows()).toEqual([{ user_id: hal.id, game_id: null }]);
    const { count } = await admin.from('games').select('id', { count: 'exact', head: true }).or(`dark.eq.${hal.id},light.eq.${hal.id}`);
    expect(count).toBe(0);
  }, 30_000);

  it('puts each of many players who search at once in exactly one game', async () => {
    const players = await Promise.all(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((n) => newPlayer(n)));
    const games = new Map<string, OnlineGame>();
    // Everyone checks in at the same moment, a few rounds, like browsers on their heartbeat.
    for (let round = 0; round < 4 && games.size < players.length; round++) {
      const replies = await Promise.all(players.filter((p) => !games.has(p.id)).map(async (p) => [p, await p.backend.seek('casual')] as const));
      for (const [p, reply] of replies) if ('game' in reply) games.set(p.id, reply.game);
    }
    expect(games.size).toBe(players.length);
    const byGame = new Map<string, string[]>();
    for (const [player, game] of games) byGame.set(game.id, [...(byGame.get(game.id) ?? []), player]);
    expect(byGame.size).toBe(3);
    for (const [id, seated] of byGame) {
      const game = (await admin.from('games').select('dark, light').eq('id', id).single()).data as { dark: string; light: string };
      expect(new Set(seated)).toEqual(new Set([game.dark, game.light]));
    }
    expect(await queueRows()).toEqual([]);
  }, 60_000);

  it('keeps the queue private: browsers cannot read it, write it, pair directly or listen to others', async () => {
    const ivy = await newPlayer('ivy');
    const jack = await newPlayer('jack');
    await jack.backend.seek('casual');

    const raw = createClient(url!, anonKey!, { auth: { persistSession: false } });
    expect((await raw.auth.signInWithPassword({ email: ivy.email, password: PASSWORD })).error).toBeNull();
    expect((await raw.from('match_queue').select('*')).error?.code).toBe('42501'); // permission denied
    expect((await raw.from('match_queue').insert({ user_id: ivy.id, mode: 'casual', rating: 1 })).error).not.toBeNull();
    expect((await raw.from('match_queue').delete().eq('user_id', jack.id)).error).not.toBeNull();
    expect((await raw.rpc('enter_queue', { p_user: ivy.id, p_mode: 'casual', p_stale_ms: 1000 })).error).not.toBeNull();
    const pair = await raw.rpc('pair_from_queue', {
      p_caller: ivy.id, p_other: jack.id, p_mode: 'casual', p_caller_side: 0, p_clock_ms: [1, 1], p_increment_ms: 0,
    });
    expect(pair.error).not.toBeNull();
    expect(await queueRows()).toEqual([{ user_id: jack.id, game_id: null }]);

    // Ivy may not listen on Jack's queue channel.
    const status = await new Promise<string>((resolve) => {
      raw.realtime.setAuth().then(() => {
        raw.channel(`queue:${jack.id}`, { config: { private: true } }).subscribe((s) => resolve(s));
      });
    });
    expect(status).toBe('CHANNEL_ERROR');
    await raw.removeAllChannels();
    await jack.backend.unseek();
  }, 30_000);
});
