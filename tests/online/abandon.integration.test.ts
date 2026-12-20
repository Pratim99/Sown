/**
 * Players who leave a game, on a real Supabase stack: activity reports are
 * stored by the real game server function, a player still reporting cannot
 * be claimed, a player idle past the limit in their own turn loses (a ranked
 * match as a whole, rated once for the player who stayed), and browsers can
 * neither read nor write the activity table. The only shortcut is a
 * service-role client that moves timestamps back to stand in for waiting.
 *
 * Needs SUPABASE_TEST_URL, SUPABASE_TEST_ANON_KEY and SUPABASE_TEST_SERVICE_KEY.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { OnlineError, createSupabaseBackend, type OnlineBackend } from '../../src/online/backend';
import { SERVER_IDLE_LIMIT_MS } from '../../src/shared/presence';
import type { OnlineGame } from '../../src/shared/protocol';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;
const serviceKey = import.meta.env.SUPABASE_TEST_SERVICE_KEY as string | undefined;

if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey || !serviceKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY / SUPABASE_TEST_SERVICE_KEY are missing.');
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

describe.skipIf(!url || !anonKey || !serviceKey)('leaving a game on Supabase', () => {
  const admin = createClient(url ?? 'http://x', serviceKey ?? 'x', { auth: { persistSession: false } });
  const past = (iso: string, ms: number) => new Date(Date.parse(iso) - ms).toISOString();

  /** `a` creates a game of `mode` as Dark and `b` joins it. */
  async function start(a: OnlineBackend, b: OnlineBackend, mode: 'casual' | 'ranked'): Promise<OnlineGame> {
    const created = await a.send({ action: 'create', side: 0, mode });
    return b.send({ action: 'join', code: created.code });
  }

  /** Moves the game's turn start (and Dark's stored activity, if any) back by `ms`. */
  async function age(game: OnlineGame, darkId: string, ms: number): Promise<void> {
    const g = (await admin.from('games').select('turn_started_at').eq('id', game.id).single()).data as { turn_started_at: string };
    expect((await admin.from('games').update({ turn_started_at: past(g.turn_started_at, ms) }).eq('id', game.id)).error).toBeNull();
    const row = (await admin.from('game_activity').select('active_at').eq('game_id', game.id).eq('user_id', darkId).maybeSingle()).data as
      { active_at: string } | null;
    if (row) {
      const { error } = await admin.from('game_activity').update({ active_at: past(row.active_at, ms) }).eq('game_id', game.id).eq('user_id', darkId);
      expect(error).toBeNull();
    }
  }

  it('keeps an active player in, and ends a casual game once they leave', async () => {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');
    const aliceId = alice.user()!.id;
    const game = await start(alice, bob, 'casual');

    // Alice's turn has run past the limit, but she reported activity a moment ago: Bob is refused.
    await alice.send({ action: 'active', gameId: game.id });
    await age(game, aliceId, 60_000);
    const g = (await admin.from('games').select('turn_started_at').eq('id', game.id).single()).data as { turn_started_at: string };
    expect((await admin.from('games').update({ turn_started_at: past(g.turn_started_at, SERVER_IDLE_LIMIT_MS) }).eq('id', game.id)).error).toBeNull();
    await expectCode(bob.send({ action: 'abandon', gameId: game.id }), 'conflict');
    // Alice may not claim against herself on her own turn.
    await expectCode(alice.send({ action: 'abandon', gameId: game.id }), 'conflict');

    // She goes quiet for longer than the limit: Bob wins the game.
    await age(game, aliceId, SERVER_IDLE_LIMIT_MS);
    expect(await bob.send({ action: 'abandon', gameId: game.id })).toMatchObject({ status: 'finished', result: { winner: 1, reason: 'abandon' } });
    // Casual games are unrated.
    const [pb] = await bob.profiles([bob.user()!.id]);
    expect(pb).toMatchObject({ rating: 1200, games_played: 0 });
  }, 30_000);

  it('forfeits a ranked match for the player who left and rates it once', async () => {
    const carol = await newPlayer('carol');
    const dave = await newPlayer('dave');
    const carolId = carol.user()!.id;
    const game = await start(carol, dave, 'ranked');

    await age(game, carolId, SERVER_IDLE_LIMIT_MS + 5_000);
    expect(await dave.send({ action: 'abandon', gameId: game.id })).toMatchObject({
      status: 'finished', result: { winner: 1, reason: 'abandon' }, next_game: null,
    });
    expect(await dave.getMatch(game.match_id!)).toMatchObject({ status: 'finished', result: { winner: 'b' }, rating_delta: [-20, 20] });
    const [pc] = await carol.profiles([carolId]);
    const [pd] = await dave.profiles([dave.user()!.id]);
    expect(pc).toMatchObject({ rating: 1180, losses: 1 });
    expect(pd).toMatchObject({ rating: 1220, wins: 1 });
  }, 30_000);

  it('keeps activity private to the server', async () => {
    const erin = await newPlayer('erin');
    const frank = await newPlayer('frank');
    const game = await start(erin, frank, 'casual');
    await erin.send({ action: 'active', gameId: game.id });

    const raw = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const tag = Math.random().toString(36).slice(2, 8);
    expect((await raw.auth.signUp({ email: `snoop-${tag}@example.com`, password: 'correct-horse-9' })).error).toBeNull();
    expect((await raw.from('game_activity').select('*')).error?.code).toBe('42501');
    expect((await raw.from('game_activity').insert({ game_id: game.id, user_id: erin.user()!.id })).error).not.toBeNull();
    expect((await raw.rpc('touch_game_activity', { p_game: game.id, p_user: erin.user()!.id })).error).not.toBeNull();
    // An onlooker can neither report for a game nor claim it.
    const snoop = await newPlayer('snoop');
    await expectCode(snoop.send({ action: 'active', gameId: game.id }), 'forbidden');
    await expectCode(snoop.send({ action: 'abandon', gameId: game.id }), 'forbidden');
  }, 30_000);
});
