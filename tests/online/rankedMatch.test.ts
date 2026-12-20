/**
 * Ranked best-of-5 matches on the server (server/game/service.ts and
 * server/game/match.ts) with an in-memory store: the match starts when its
 * first game is joined, every finished game moves it on (next game with
 * colours swapped and fresh 10+5 clocks), and it ends as soon as one player
 * cannot be caught, or when a player concedes it.
 */
import { describe, expect, it } from 'vitest';
import { legalMoves } from '../../src/core';
import { parseRequest } from '../../server/game/handler';
import { planMatchUpdate } from '../../server/game/match';
import { ServiceError, cancelGame, createGame, joinGame, playMove, resign, secureRandom } from '../../server/game/service';
import { claimAbandon } from '../../server/game/abandon';
import { claimTimeout } from '../../server/game/timeout';
import { BETWEEN_GAMES_MS, type OnlineMatch } from '../../src/shared/match';
import { replay, sideOf, type OnlineGame } from '../../src/shared/protocol';
import { CLOCK_GRACE_SECONDS, TIME_CONTROLS, clockStartsInMs, timeLeft, turnTimedOut } from '../../src/shared/turnClock';
import { MemoryStore } from './memoryStore';

const RANKED_CLOCK = [TIME_CONTROLS.ranked.baseMs, TIME_CONTROLS.ranked.baseMs];

/** Starts a ranked match: alice creates it as `side`, bob joins. Returns game 1. */
async function startMatch(side: 0 | 1 = 0, store = new MemoryStore()): Promise<{ store: MemoryStore; game: OnlineGame }> {
  const created = await createGame(store, 'alice', side, secureRandom, 'ranked');
  return { store, game: await joinGame(store, 'bob', created.code) };
}

/** The match of `game`, as stored. */
function matchOf(store: MemoryStore, game: OnlineGame): OnlineMatch {
  return store.matches.get(game.match_id!)!;
}

/** Ends `game` with `loser` resigning; returns the next game of the match, or null when it is over. */
async function lose(store: MemoryStore, game: OnlineGame, loser: string): Promise<OnlineGame | null> {
  const ended = await resign(store, loser, game.id);
  expect(ended.status).toBe('finished');
  return ended.next_game ? store.getGame(ended.next_game) : null;
}

/** A match record for planMatchUpdate, with alice as A playing Dark first. */
function matchRow(fields: Partial<OnlineMatch> = {}): OnlineMatch {
  return {
    id: 'm1', status: 'active', player_a: 'alice', player_b: 'bob', a_first_side: 0, games_played: 0,
    points: [0, 0], current_game: 'g1', result: null, rating_delta: null, created_at: '', updated_at: '', ...fields,
  };
}

describe('ranked matches', () => {
  it('starts a match when the first game is joined, with the creator as player A', async () => {
    const store = new MemoryStore();
    const created = await createGame(store, 'alice', 1, secureRandom, 'ranked');
    expect(created).toMatchObject({ mode: 'ranked', status: 'waiting', match_id: null, clock_ms: RANKED_CLOCK });
    expect(store.matches.size).toBe(0);

    const game = await joinGame(store, 'bob', created.code);
    expect(game).toMatchObject({ status: 'active', match_game: 1, dark: 'bob', light: 'alice' });
    expect(matchOf(store, game)).toMatchObject({
      status: 'active', player_a: 'alice', player_b: 'bob', a_first_side: 1, games_played: 0, points: [0, 0], current_game: game.id,
    });
  });

  it('cancels a waiting ranked game without ever creating a match', async () => {
    const store = new MemoryStore();
    const created = await createGame(store, 'alice', 0, secureRandom, 'ranked');
    expect((await cancelGame(store, 'alice', created.id)).status).toBe('aborted');
    expect(store.matches.size).toBe(0);
  });

  it('creates the next game when one ends, with colours swapped and fresh clocks', async () => {
    const { store, game } = await startMatch(0);
    const game2 = await lose(store, game, 'bob');
    expect(game2).toMatchObject({
      status: 'active', mode: 'ranked', match_id: game.match_id, match_game: 2,
      dark: 'bob', light: 'alice', moves: [], clock_ms: RANKED_CLOCK, increment_ms: TIME_CONTROLS.ranked.incrementMs, code: '',
    });
    expect(matchOf(store, game)).toMatchObject({ status: 'active', games_played: 1, points: [2, 0], current_game: game2!.id });
    // The finished game points at the next one, so both browsers can follow.
    expect(store.games.get(game.id)!.next_game).toBe(game2!.id);
    // The next game cannot be joined by anyone else: it has no invite code.
    await expect(joinGame(store, 'carol', '')).rejects.toBeInstanceOf(ServiceError);
  });

  it('ends a 3–0 sweep after three games and creates no fourth', async () => {
    const { store, game } = await startMatch(0);
    const g2 = await lose(store, game, 'bob');
    const g3 = await lose(store, g2!, 'bob');
    expect(g3).toMatchObject({ dark: 'alice', match_game: 3 });
    expect(await lose(store, g3!, 'bob')).toBeNull();
    expect(matchOf(store, game)).toMatchObject({ status: 'finished', games_played: 3, points: [6, 0], result: { winner: 'a' }, current_game: g3!.id });
  });

  it('plays all five games when it is close, and the fifth decides it', async () => {
    const { store, game } = await startMatch(1);
    // alice (A) wins 1 and 3, bob (B) wins 2 and 4: 2–2 after four games.
    let g: OnlineGame | null = game;
    for (const loser of ['bob', 'alice', 'bob', 'alice']) g = await lose(store, g!, loser);
    expect(g).toMatchObject({ match_game: 5, dark: 'bob', light: 'alice' });
    expect(matchOf(store, game)).toMatchObject({ status: 'active', points: [4, 4], games_played: 4 });
    expect(await lose(store, g!, 'alice')).toBeNull();
    expect(matchOf(store, game)).toMatchObject({ status: 'finished', points: [4, 6], games_played: 5, result: { winner: 'b' } });
  });

  it('credits a game won on the board to the right player, by colour', async () => {
    const { store, game } = await startMatch(0);
    const g2 = await lose(store, game, 'alice');
    // Play game 2 (bob is Dark) to its natural end with the first legal move each time.
    let g = g2!;
    while (g.status === 'active') {
      const state = replay(g.moves);
      const user = state.toMove === sideOf(g, 'alice') ? 'alice' : 'bob';
      g = await playMove(store, user, g.id, g.move_count, legalMoves(state)[0]);
    }
    expect(g.result).not.toBeNull();
    const winner = g.result!.winner;
    const expected: [number, number] = winner === null ? [1, 3] : sideOf(g, 'alice') === winner ? [2, 2] : [0, 4];
    expect(matchOf(store, game)).toMatchObject({ games_played: 2, points: expected, status: 'active' });
    expect(g.next_game).not.toBeNull();
  });

  it('counts a loss on time as a lost game and goes on to the next', async () => {
    const clock = { t: Date.parse('2026-12-15T12:00:00Z') };
    const { store, game } = await startMatch(0, new MemoryStore(() => clock.t));
    clock.t += TIME_CONTROLS.ranked.baseMs + CLOCK_GRACE_SECONDS * 1000 + 1;
    const ended = await claimTimeout(store, 'bob', game.id, () => clock.t);
    expect(ended.result).toEqual({ winner: 1, reason: 'timeout' });
    expect(matchOf(store, game)).toMatchObject({ points: [0, 2], games_played: 1 });
    // The next game's clock starts fresh after the break, not from the old game.
    const g2 = (await store.getGame(ended.next_game!))!;
    expect(Date.parse(g2.turn_started_at)).toBe(clock.t + BETWEEN_GAMES_MS);
  });

  it('lets a player concede the whole match, whatever the score', async () => {
    const { store, game } = await startMatch(0);
    const g2 = await lose(store, game, 'bob'); // alice leads 1–0
    const ended = await resign(store, 'alice', g2!.id, true);
    expect(ended).toMatchObject({ status: 'finished', result: { winner: 0, reason: 'resign' }, next_game: null });
    expect(matchOf(store, game)).toMatchObject({ status: 'finished', points: [2, 2], result: { winner: 'b' } });
    await expect(resign(store, 'bob', g2!.id)).rejects.toBeInstanceOf(ServiceError);
  });

  it('keeps casual games single and matchless', async () => {
    const store = new MemoryStore();
    const created = await createGame(store, 'alice', 0);
    const game = await joinGame(store, 'bob', created.code);
    expect(game).toMatchObject({ mode: 'casual', match_id: null, clock_ms: [TIME_CONTROLS.casual.baseMs, TIME_CONTROLS.casual.baseMs] });
    expect(await resign(store, 'bob', game.id, true)).toMatchObject({ status: 'finished', next_game: null });
    expect(store.matches.size).toBe(0);
  });
});

describe('match planning', () => {
  it('scores a drawn game half a point each', () => {
    const plan = planMatchUpdate(matchRow(), { match_game: 1 }, { winner: null, reason: 'draw' });
    expect(plan).toMatchObject({ points: [1, 1], games_played: 1, result: null, score: null });
    expect(plan.next).toMatchObject({ dark: 'bob', light: 'alice', start_delay_ms: BETWEEN_GAMES_MS });
  });

  it('holds the next game\'s clock during the break between games', async () => {
    const clock = { t: Date.parse('2026-12-18T12:00:00Z') };
    const { store, game } = await startMatch(0, new MemoryStore(() => clock.t));
    const g2 = (await lose(store, game, 'bob'))!;
    // Bob (Dark in game 2) is still reading the result: nothing comes off his clock.
    expect(clockStartsInMs(g2, clock.t)).toBe(BETWEEN_GAMES_MS);
    clock.t += BETWEEN_GAMES_MS / 2;
    expect(timeLeft(g2, 0, clock.t)).toBe(TIME_CONTROLS.ranked.baseMs);
    // Nobody can call him gone or out of time during the break.
    await expect(claimAbandon(store, 'alice', g2.id, () => clock.t)).rejects.toBeInstanceOf(ServiceError);
    expect(turnTimedOut(g2, clock.t)).toBe(false);
    // His first move, half-way through the break, starts his clock then.
    const placed = await playMove(store, 'bob', g2.id, 0, legalMoves(replay([]))[0], () => clock.t);
    expect(Date.parse(placed.turn_started_at)).toBe(clock.t);
    clock.t += 4000;
    const sown = await playMove(store, 'bob', g2.id, 1, legalMoves(replay(placed.moves))[0], () => clock.t);
    expect(sown.clock_ms[0]).toBe(TIME_CONTROLS.ranked.baseMs - 4000 + TIME_CONTROLS.ranked.incrementMs);
  });

  it('starts the clock when the break ends if the first player has not moved', async () => {
    const clock = { t: Date.parse('2026-12-18T12:00:00Z') };
    const { store, game } = await startMatch(0, new MemoryStore(() => clock.t));
    const g2 = (await lose(store, game, 'bob'))!;
    clock.t += BETWEEN_GAMES_MS + 10_000;
    expect(clockStartsInMs(g2, clock.t)).toBe(0);
    expect(timeLeft(g2, 0, clock.t)).toBe(TIME_CONTROLS.ranked.baseMs - 10_000);
  });

  it('ends a match drawn 2½–2½ after five games', () => {
    const plan = planMatchUpdate(matchRow({ points: [4, 4], games_played: 4 }), { match_game: 5 }, { winner: null, reason: 'draw' });
    expect(plan).toEqual({ points: [5, 5], games_played: 5, result: { winner: null }, score: 0.5, next: null });
  });

  it('ends a match on the current score when a player\'s account is gone', () => {
    const plan = planMatchUpdate(matchRow({ player_b: null }), { match_game: 1 }, { winner: 0, reason: 'resign' });
    expect(plan).toMatchObject({ points: [2, 0], result: { winner: 'a' }, score: 1, next: null });
  });

  it('scores a decided match by its margin: 3–0 is 1, 3–2 is 0.6', () => {
    // A (Dark in odd games) wins game 3 for 3–0.
    expect(planMatchUpdate(matchRow({ points: [4, 0], games_played: 2 }), { match_game: 3 }, { winner: 0, reason: 'wells' }).score).toBe(1);
    // B, Light in odd games, wins game 5 for 2–3.
    const close = planMatchUpdate(matchRow({ points: [4, 4], games_played: 4 }), { match_game: 5 }, { winner: 1, reason: 'wells' });
    expect(close).toMatchObject({ points: [4, 6], result: { winner: 'b' } });
    expect(close.score).toBeCloseTo(0.4);
  });

  it('gives the full score to the winner of a conceded match, whatever the points', () => {
    // A leads 2–0 but concedes the whole match while playing Dark in game 3.
    const plan = planMatchUpdate(matchRow({ points: [4, 0], games_played: 2 }), { match_game: 3 }, { winner: 1, reason: 'resign' }, 'a');
    expect(plan).toMatchObject({ points: [4, 2], result: { winner: 'b' }, score: 0, next: null });
  });
});

describe('ranked requests', () => {
  it('parses the mode and the concede-the-match flag', () => {
    expect(parseRequest({ action: 'create', side: 0 })).toEqual({ action: 'create', side: 0 });
    expect(parseRequest({ action: 'create', side: 1, mode: 'ranked' })).toEqual({ action: 'create', side: 1, mode: 'ranked' });
    expect(parseRequest({ action: 'create', side: 1, mode: 'blitz' })).toBeNull();
    expect(parseRequest({ action: 'resign', gameId: 'g1', match: true })).toEqual({ action: 'resign', gameId: 'g1', match: true });
    expect(parseRequest({ action: 'resign', gameId: 'g1', match: false })).toEqual({ action: 'resign', gameId: 'g1' });
    expect(parseRequest({ action: 'resign', gameId: 'g1', match: 'yes' })).toBeNull();
  });
});
