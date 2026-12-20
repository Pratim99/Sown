/**
 * Ranked best-of-5 matches on a real Supabase stack: joining starts the
 * match, each finished game creates the next one in the same transaction
 * (colours swapped, fresh 10+5 clocks), the match is rated once when it is
 * decided, a ranked clock that runs out loses that game, win streaks grow
 * and reset match by match, and browsers can read matches but never write
 * them. Needs the same settings as
 * turnClock.integration.test.ts.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { legalMoves } from '../../src/core';
import { OnlineError, createSupabaseBackend, type OnlineBackend } from '../../src/online/backend';
import { replay, type OnlineGame } from '../../src/online/protocol';
import { RATING_FLOOR, matchScore, ratingChange } from '../../src/online/rating';
import { BETWEEN_GAMES_MS } from '../../src/online/match';
import { CLOCK_GRACE_SECONDS, TIME_CONTROLS } from '../../src/online/turnClock';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;
const serviceKey = import.meta.env.SUPABASE_TEST_SERVICE_KEY as string | undefined;

if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey || !serviceKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY / SUPABASE_TEST_SERVICE_KEY are missing.');
}

const RANKED = TIME_CONTROLS.ranked;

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

/** Starts a ranked match: `a` creates it as Dark, `b` joins. Returns game 1. */
async function startMatch(a: OnlineBackend, b: OnlineBackend): Promise<OnlineGame> {
  const created = await a.send({ action: 'create', side: 0, mode: 'ranked' });
  expect(created).toMatchObject({ mode: 'ranked', status: 'waiting', clock_ms: [RANKED.baseMs, RANKED.baseMs], increment_ms: RANKED.incrementMs });
  return b.send({ action: 'join', code: created.code });
}

/** `loser` resigns `game`; returns the match's next game as the loser sees it, or null when the match is over. */
async function lose(loser: OnlineBackend, game: OnlineGame): Promise<OnlineGame | null> {
  const ended = await loser.send({ action: 'resign', gameId: game.id });
  expect(ended.status).toBe('finished');
  return ended.next_game ? loser.getGame(ended.next_game) : null;
}

describe.skipIf(!url || !anonKey || !serviceKey)('ranked matches on Supabase', () => {
  it('plays a match game by game and rates it once, when it is decided', async () => {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');
    const aliceId = alice.user()!.id;
    const bobId = bob.user()!.id;

    const game1 = await startMatch(alice, bob);
    expect(game1).toMatchObject({ status: 'active', dark: aliceId, light: bobId, match_game: 1 });
    const matchId = game1.match_id!;
    expect(await bob.getMatch(matchId)).toMatchObject({
      status: 'active', player_a: aliceId, player_b: bobId, a_first_side: 0, games_played: 0, points: [0, 0], current_game: game1.id,
    });

    // Live updates carry the next game, so a watching browser can follow it.
    const seen: OnlineGame[] = [];
    const stop = alice.watch(game1.id, (g) => seen.push(g));
    await new Promise((r) => setTimeout(r, 1500));

    // Game 1: Bob plays a turn, then resigns. Alice leads 1–0 and nobody's rating moves yet.
    let g = await alice.send({ action: 'move', gameId: game1.id, seq: 0, move: legalMoves(replay([]))[0] });
    g = await alice.send({ action: 'move', gameId: g.id, seq: 1, move: legalMoves(replay(g.moves))[0] });
    const game2 = (await lose(bob, g))!;
    expect(game2).toMatchObject({
      status: 'active', mode: 'ranked', match_id: matchId, match_game: 2, dark: bobId, light: aliceId,
      move_count: 0, clock_ms: [RANKED.baseMs, RANKED.baseMs], code: '',
    });
    expect((await alice.getGame(game1.id))!).toMatchObject({ status: 'finished', next_game: game2.id, rating_delta: null });
    expect(await alice.getMatch(matchId)).toMatchObject({ status: 'active', games_played: 1, points: [2, 0], current_game: game2.id, rating_delta: null });
    const start = Date.now();
    while (!seen.some((x) => x.next_game === game2.id) && Date.now() - start < 5000) await new Promise((r) => setTimeout(r, 50));
    stop();
    expect(seen.some((x) => x.next_game === game2.id)).toBe(true);
    let [pa] = await alice.profiles([aliceId]);
    expect(pa).toMatchObject({ rating: 1200, games_played: 0 });

    // Only the players' own moves are accepted in game 2, by colour: Bob is Dark now.
    await expectCode(alice.send({ action: 'move', gameId: game2.id, seq: 0, move: legalMoves(replay([]))[0] }), 'forbidden');

    // Games 2 and 3: Bob loses both. 3–0 ends the match; it is rated once:
    // both ratings are provisional (K 40) and a sweep scores 1, so ±20.
    const game3 = (await lose(bob, game2))!;
    expect(game3).toMatchObject({ match_game: 3, dark: aliceId, light: bobId });
    expect(await lose(bob, game3)).toBeNull();
    expect(await bob.getMatch(matchId)).toMatchObject({
      status: 'finished', games_played: 3, points: [6, 0], result: { winner: 'a' }, rating_delta: [20, -20], current_game: game3.id,
    });
    [pa] = await alice.profiles([aliceId]);
    const [pb] = await bob.profiles([bobId]);
    expect(pa).toMatchObject({ rating: 1220, games_played: 1, wins: 1 });
    expect(pb).toMatchObject({ rating: 1180, games_played: 1, losses: 1 });

    // The win starts Alice's streak; Bob's loss leaves him on none. Anyone may read streaks.
    const stats = await bob.playerStats([aliceId, bobId]);
    expect(stats).toEqual(expect.arrayContaining([
      { player_id: aliceId, current_streak: 1, best_streak: 1 },
      { player_id: bobId, current_streak: 0, best_streak: 0 },
    ]));
    expect((await bob.topStreaks(1000)).map((s) => s.player_id)).toContain(aliceId);
    expect(await alice.myOpenGames(10)).toEqual([]);
  }, 60_000);

  it('counts a ranked game lost on time and lets a player concede the match', async () => {
    const carol = await newPlayer('carol');
    const dave = await newPlayer('dave');
    const game1 = await startMatch(carol, dave);

    // Carol (Dark) lets her 10 minutes run out: Dave claims game 1 on time.
    const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const past = new Date(Date.parse(game1.turn_started_at) - RANKED.baseMs - (CLOCK_GRACE_SECONDS + 5) * 1000).toISOString();
    expect((await admin.from('games').update({ turn_started_at: past }).eq('id', game1.id)).error).toBeNull();
    await expectCode(carol.send({ action: 'move', gameId: game1.id, seq: 0, move: legalMoves(replay([]))[0] }), 'conflict');
    const ended = (await dave.getGame(game1.id))!;
    expect(ended).toMatchObject({ status: 'finished', result: { winner: 1, reason: 'timeout' } });
    expect(await dave.getMatch(game1.match_id!)).toMatchObject({ status: 'active', points: [0, 2] });

    // Game 2 starts with fresh clocks; Carol concedes the whole match from there.
    const game2 = (await carol.getGame(ended.next_game!))!;
    expect(Date.parse(game2.turn_started_at)).toBeGreaterThan(Date.now() - 60_000);
    const conceded = await carol.send({ action: 'resign', gameId: game2.id, match: true });
    expect(conceded).toMatchObject({ status: 'finished', next_game: null });
    expect(await dave.getMatch(game1.match_id!)).toMatchObject({ status: 'finished', points: [0, 4], result: { winner: 'b' }, rating_delta: [-20, 20] });
  }, 60_000);

  it('extends a win streak match by match, ends it on a loss, and keeps the best streak', async () => {
    const henry = await newPlayer('henry');
    const ivy = await newPlayer('ivy');
    const henryId = henry.user()!.id;
    const ivyId = ivy.user()!.id;

    /** Plays one ranked match that `loser` concedes straight away. */
    const concedeMatch = async (creator: OnlineBackend, joiner: OnlineBackend, loser: OnlineBackend): Promise<void> => {
      const game = await startMatch(creator, joiner);
      const ended = await loser.send({ action: 'resign', gameId: game.id, match: true });
      expect(ended).toMatchObject({ status: 'finished', next_game: null });
      expect((await loser.getMatch(game.match_id!))!.status).toBe('finished');
    };

    // Henry wins two matches in a row (as creator, then as joiner): a streak of 2.
    await concedeMatch(henry, ivy, ivy);
    await concedeMatch(ivy, henry, ivy);
    expect(await ivy.playerStats([henryId, ivyId])).toEqual(expect.arrayContaining([
      { player_id: henryId, current_streak: 2, best_streak: 2 },
      { player_id: ivyId, current_streak: 0, best_streak: 0 },
    ]));

    // Henry then loses one: his streak ends but his best is kept, and Ivy's starts.
    await concedeMatch(henry, ivy, henry);
    expect(await henry.playerStats([henryId, ivyId])).toEqual(expect.arrayContaining([
      { player_id: henryId, current_streak: 0, best_streak: 2 },
      { player_id: ivyId, current_streak: 1, best_streak: 1 },
    ]));
    // The streaks board lists only players on a live streak.
    const live = (await henry.topStreaks(1000)).map((st) => st.player_id);
    expect(live).toContain(ivyId);
    expect(live).not.toContain(henryId);
  }, 60_000);

  it('keeps matches read-only for browsers', async () => {
    const erin = await newPlayer('erin');
    const frank = await newPlayer('frank');
    const game = await startMatch(erin, frank);
    const raw = createClient(url!, anonKey!);
    await raw.from('matches').update({ points: [6, 0], status: 'finished' }).eq('id', game.match_id!);
    await raw.from('matches').insert({ player_a: erin.user()!.id, player_b: frank.user()!.id, a_first_side: 0 });
    expect(await erin.getMatch(game.match_id!)).toMatchObject({ status: 'active', points: [0, 0] });
    const ownRpc = await raw.rpc('start_game', { p_game: game.id, p_seat: 'dark', p_user: frank.user()!.id });
    expect(ownRpc.error).not.toBeNull();
    const rate = await raw.rpc('rate_match', { p_match: game.match_id!, p_score: 1 });
    expect(rate.error).not.toBeNull();
    await raw.from('rating_history').insert({ player: erin.user()!.id, match_id: game.match_id!, rating_before: 1200, rating_after: 2000 });
    expect((await raw.from('rating_history').select('id').eq('player', erin.user()!.id)).data).toEqual([]);
    const [e] = await erin.profiles([erin.user()!.id]);
    expect(e.rating).toBe(1200);
    // Streaks are written only by rate_match.
    expect((await raw.rpc('record_match_result', { p_player: erin.user()!.id, p_won: true })).error).not.toBeNull();
    await raw.from('player_stats').insert({ player_id: erin.user()!.id, current_streak: 99, best_streak: 99 });
    expect(await erin.playerStats([erin.user()!.id])).toEqual([]);
  }, 30_000);

  it('rates by margin with each player\'s own K-factor, records history, and keeps the floor', async () => {
    const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const gina = await newPlayer('gina');
    const hugo = await newPlayer('hugo');
    const ginaId = gina.user()!.id;
    const hugoId = hugo.user()!.id;
    // Gina is an established 1350 (K 20); Hugo a provisional 1200 (K 40).
    expect((await admin.from('profiles').update({ rating: 1350, games_played: 12 }).eq('id', ginaId)).error).toBeNull();
    expect((await admin.from('profiles').update({ rating: 1200, games_played: 3 }).eq('id', hugoId)).error).toBeNull();

    // Games alternate winners from Gina for a 3–2: whoever does not win resigns.
    let game: OnlineGame | null = await startMatch(gina, hugo);
    const matchId = game.match_id!;
    for (const loser of [hugo, gina, hugo, gina, hugo]) game = await lose(loser, game!);
    expect(game).toBeNull();

    const score = matchScore([6, 4], { winner: 'a' }, false);
    const expected = [ratingChange(1350, 12, 1200, score), ratingChange(1200, 3, 1350, 1 - score)];
    const match = (await gina.getMatch(matchId))!;
    expect(match).toMatchObject({ status: 'finished', points: [6, 4], result: { winner: 'a' }, rating_delta: expected });
    // The favourite only edged it, so Gina loses rating and Hugo gains more than she loses.
    expect(expected[0]).toBeLessThan(0);
    expect(expected[1]).toBeGreaterThan(-expected[0]);

    const [g] = await gina.profiles([ginaId]);
    const [h] = await gina.profiles([hugoId]);
    expect(g).toMatchObject({ rating: 1350 + expected[0], games_played: 13, wins: 1 });
    expect(h).toMatchObject({ rating: 1200 + expected[1], games_played: 4, losses: 1 });

    // Anyone can read the history; one row per player for the match.
    const raw = createClient(url!, anonKey!);
    const { data: history } = await raw.from('rating_history').select('player, opponent, rating_before, rating_after').eq('match_id', matchId);
    expect(history).toHaveLength(2);
    expect(history).toEqual(expect.arrayContaining([
      { player: ginaId, opponent: hugoId, rating_before: 1350, rating_after: 1350 + expected[0] },
      { player: hugoId, opponent: ginaId, rating_before: 1200, rating_after: 1200 + expected[1] },
    ]));

    // The Leaderboards tab's reads: recent rating changes, the wins board, and
    // a rank count that includes Gina (listed: 13 rated matches) when counting from just below her rating.
    const recent = await gina.ratingGains(new Date(Date.now() - 3_600_000), new Date(Date.now() + 60_000), 1, 200);
    expect(recent).toEqual(expect.arrayContaining([
      expect.objectContaining({ player: ginaId, gain: expected[0], matches: 1 }),
      expect.objectContaining({ player: hugoId, gain: expected[1], matches: 1 }),
    ]));
    // Too few matches for a season place (3 needed), and no finished season has trophies for them yet.
    expect((await gina.ratingGains(new Date(Date.now() - 3_600_000), new Date(Date.now() + 60_000), 3, 200))
      .map((g) => g.player)).not.toContain(ginaId);
    expect(await gina.seasonTrophies([ginaId, hugoId])).toEqual([]);
    expect((await gina.leaderboard(1000, 'wins')).map((p) => p.id)).toContain(ginaId);
    expect(await gina.playersRatedAbove(g.rating - 1)).toBeGreaterThanOrEqual(1);

    // A player near the floor who is swept stops at it.
    const ivy = await newPlayer('ivy');
    const jon = await newPlayer('jon');
    expect((await admin.from('profiles').update({ rating: RATING_FLOOR + 5 }).in('id', [ivy.user()!.id, jon.user()!.id])).error).toBeNull();
    game = await startMatch(ivy, jon);
    for (let i = 0; i < 3; i++) game = await lose(jon, game!);
    const [j] = await jon.profiles([jon.user()!.id]);
    expect(j.rating).toBe(RATING_FLOOR);
  }, 90_000);

  it('holds the next game\'s clock during the break, and starts it at the first move', async () => {
    const kim = await newPlayer('kim');
    const lou = await newPlayer('lou');
    const game1 = await startMatch(kim, lou);
    const before = Date.now();
    const game2 = (await lose(lou, game1))!;
    // Lou plays Dark in game 2; their turn starts once the break is over.
    const startsAt = Date.parse(game2.turn_started_at);
    expect(startsAt).toBeGreaterThan(before + BETWEEN_GAMES_MS - 5_000);
    expect(startsAt).toBeLessThan(Date.now() + BETWEEN_GAMES_MS + 5_000);

    // Kim cannot call Lou gone or out of time during the break.
    await expectCode(kim.send({ action: 'abandon', gameId: game2.id }), 'conflict');
    await expectCode(kim.send({ action: 'timeout', gameId: game2.id }), 'conflict');

    // Lou's first move starts the clock at once; the sow is charged from it.
    const placed = await lou.send({ action: 'move', gameId: game2.id, seq: 0, move: legalMoves(replay([]))[0] });
    expect(Date.parse(placed.turn_started_at)).toBeLessThan(Date.now() + 5_000);
    const sown = await lou.send({ action: 'move', gameId: game2.id, seq: 1, move: legalMoves(replay(placed.moves))[0] });
    expect(sown.clock_ms[0]).toBeGreaterThan(RANKED.baseMs + RANKED.incrementMs - 10_000);
    expect(sown.clock_ms[0]).toBeLessThanOrEqual(RANKED.baseMs + RANKED.incrementMs);
  }, 60_000);

  it('awards trophies to the top three of a finished season with 3+ matches', async () => {
    const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const [kim, lea, max, ned] = await Promise.all(['kim', 'lea', 'max', 'ned'].map(newPlayer));
    const ids = [kim, lea, max, ned].map((p) => p.user()!.id);
    // A day in last month (UTC), far from the month's edges.
    const now = new Date();
    const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15, 12)).toISOString();
    // Each player plays three rated matches last month: kim +60, lea +30, max +15, ned -40.
    const gains = [[20, 20, 20], [10, 10, 10], [5, 5, 5], [-20, -10, -10]];
    for (let p = 0; p < 4; p++) {
      for (const delta of gains[p]) {
        const { data: m, error } = await admin.from('matches')
          .insert({ player_a: ids[p], player_b: ids[(p + 1) % 4], a_first_side: 0, status: 'finished' }).select('id').single();
        expect(error).toBeNull();
        const row = { player: ids[p], match_id: m!.id, rating_before: 1200, rating_after: 1200 + delta, created_at: lastMonth };
        expect((await admin.from('rating_history').insert(row)).error).toBeNull();
      }
    }
    const trophies = await ned.seasonTrophies(ids);
    const season = lastMonth.slice(0, 7) + '-01';
    expect(trophies).toEqual(expect.arrayContaining([
      { player: ids[0], season, place: 1 },
      { player: ids[1], season, place: 2 },
    ]));
    // Other test players may have played last month too; Ned lost rating, so he never gets one.
    expect(trophies.map((t) => t.player)).not.toContain(ids[3]);
  }, 30_000);
});
