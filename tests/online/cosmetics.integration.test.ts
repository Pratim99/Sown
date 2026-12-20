/**
 * Cosmetic rewards on a real Supabase stack: computer games reported by the
 * browser (rate-limited), guest progress brought over once, online games
 * and ranked matches counted by the database's triggers, items granted at
 * their milestones, equipping only owned items, and browsers unable to
 * write rewards directly. Needs the same settings as
 * turnClock.integration.test.ts.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { legalMoves } from '../../src/core';
import { OnlineError, createSupabaseBackend, type OnlineBackend } from '../../src/online/backend';
import { replay, type OnlineGame } from '../../src/online/protocol';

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

/** Each side plays one full turn (place and sow), so the game counts for rewards. */
async function playOneTurnEach(dark: OnlineBackend, light: OnlineBackend, game: OnlineGame): Promise<OnlineGame> {
  let g = game;
  for (const mover of [dark, dark, light, light]) {
    g = await mover.send({ action: 'move', gameId: g.id, seq: g.move_count, move: legalMoves(replay(g.moves))[0] });
  }
  return g;
}

/** Moves `player`'s last bot-game report back in time, standing in for a real game's length. */
async function pretendTimePassed(player: string): Promise<void> {
  const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
  const { error } = await admin.from('player_stats').update({ last_bot_game_at: new Date(Date.now() - 60_000).toISOString() }).eq('player_id', player);
  expect(error).toBeNull();
}

describe.skipIf(!url || !anonKey || !serviceKey)('cosmetic rewards on Supabase', () => {
  it('counts computer games, rate-limits reports and grants their items', async () => {
    const alice = await newPlayer('alice');
    const me = alice.user()!.id;
    expect((await alice.myRewards()).unlocks.size).toBe(0);

    // A first win against Easy: the first-game flair and the Easy flair.
    expect(await alice.recordBotGame('easy', true)).toEqual(['flair_apprentice', 'flair_seedling']);
    // A second report seconds later is ignored.
    expect(await alice.recordBotGame('hard', true)).toEqual([]);
    await pretendTimePassed(me);
    expect(await alice.recordBotGame('hard', true)).toEqual(['flair_hard_slayer']);

    const rewards = await alice.myRewards();
    expect(rewards.stats).toMatchObject({ games_total: 2, bot_wins_easy: 1, bot_wins_hard: 1, online_wins: 0 });
    expect([...rewards.unlocks.keys()].sort()).toEqual(['flair_apprentice', 'flair_hard_slayer', 'flair_seedling']);
    expect([...rewards.unlocks.values()].every((u) => !u.seen)).toBe(true);
    await alice.markRewardsSeen();
    expect([...(await alice.myRewards()).unlocks.values()].every((u) => u.seen)).toBe(true);
  });

  it('brings guest progress over once', async () => {
    const bob = await newPlayer('bob');
    expect(await bob.mergeGuestProgress({ games: 3, easy: 1, medium: 2, hard: 0 })).toEqual(['flair_apprentice', 'flair_journeyman', 'flair_seedling']);
    // Only once per account, and the counts are capped.
    expect(await bob.mergeGuestProgress({ games: 5000, easy: 0, medium: 0, hard: 5000 })).toEqual([]);
    expect((await bob.myRewards()).stats).toMatchObject({ games_total: 3, bot_wins_easy: 1, bot_wins_medium: 2, bot_wins_hard: 0 });
  });

  it('equips owned items only and shows them on the profile', async () => {
    const carol = await newPlayer('carol');
    const me = carol.user()!.id;
    await expect(carol.equip('flair', 'flair_seedling')).rejects.toSatisfy((e: unknown) => e instanceof OnlineError && e.code === 'forbidden');
    await carol.recordBotGame('medium', false);
    await carol.equip('flair', 'flair_seedling');
    expect((await carol.profiles([me]))[0]).toMatchObject({ flair: 'flair_seedling', title: null });
    // A flair cannot go in the title slot.
    await expect(carol.equip('title', 'flair_seedling')).rejects.toBeInstanceOf(OnlineError);
    await carol.equip('flair', null);
    expect((await carol.profiles([me]))[0]).toMatchObject({ flair: null });
  });

  it('counts online games and ranked matches through the database', async () => {
    const dave = await newPlayer('dave');
    const erin = await newPlayer('erin');

    // A casual game resigned before anyone played a turn does not count.
    const quick = await erin.send({ action: 'join', code: (await dave.send({ action: 'create', side: 0 })).code });
    await erin.send({ action: 'resign', gameId: quick.id });
    expect((await dave.myRewards()).stats.online_wins).toBe(0);

    // One that both sides played into does: Dave's first online win.
    const casual = await erin.send({ action: 'join', code: (await dave.send({ action: 'create', side: 0 })).code });
    await erin.send({ action: 'resign', gameId: (await playOneTurnEach(dave, erin, casual)).id });
    const afterCasual = await dave.myRewards();
    expect(afterCasual.stats).toMatchObject({ games_total: 1, online_wins: 1, ranked_match_wins: 0 });
    expect(afterCasual.unlocks.has('flair_first_harvest')).toBe(true);
    expect((await erin.myRewards()).stats).toMatchObject({ games_total: 1, online_wins: 0 });

    // A ranked match Erin concedes: a ranked match win for Dave, and his peak rating rises.
    const ranked = await erin.send({ action: 'join', code: (await dave.send({ action: 'create', side: 0, mode: 'ranked' })).code });
    await erin.send({ action: 'resign', gameId: ranked.id, match: true });
    const afterRanked = await dave.myRewards();
    expect(afterRanked.stats.ranked_match_wins).toBe(1);
    expect(afterRanked.stats.peak_rating).toBeGreaterThan(1200);
    expect((await erin.myRewards()).stats).toMatchObject({ ranked_match_wins: 0, peak_rating: 1200 });
  });

  it('lets browsers read rewards but never write them', async () => {
    const frank = await newPlayer('frank');
    const me = frank.user()!.id;
    await frank.recordBotGame('easy', true);
    const client = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const { data: items } = await client.from('cosmetic_items').select('id');
    expect(items!.length).toBeGreaterThan(0);
    const { data: unlocks } = await client.from('cosmetic_unlocks').select('item').eq('player', me);
    expect(unlocks!.length).toBe(2);

    // Signed in as Frank, direct writes are refused or change nothing.
    const raw = (frank as unknown as { client: SupabaseClient }).client;
    await raw.from('cosmetic_unlocks').insert({ player: me, item: 'title_grandmaster' });
    await raw.from('player_stats').update({ peak_rating: 3000 }).eq('player_id', me);
    await raw.from('profiles').update({ title: 'title_grandmaster' }).eq('id', me);
    const rewards = await frank.myRewards();
    expect(rewards.unlocks.has('title_grandmaster')).toBe(false);
    expect(rewards.stats.peak_rating).toBe(1200);
    expect((await frank.profiles([me]))[0].title).toBeNull();
  });
});
