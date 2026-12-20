/**
 * The lobby's recent list and the rematch line (src/ui/online/history.ts):
 * one entry per casual game or ranked match, outcomes and scores from the
 * local player's side, and the rematch states a finished game can show.
 */
import { describe, expect, it } from 'vitest';
import type { OnlineMatch } from '../../src/online/match';
import type { OnlineGame } from '../../src/online/protocol';
import { recentEntries, rematchState, toRecentItem } from '../../src/ui/online/history';

/** A finished game row: alice Dark, bob Light, Dark won, unless `fields` say otherwise. */
function game(fields: Partial<OnlineGame> = {}): OnlineGame {
  return {
    id: 'g1', code: '', status: 'finished', dark: 'alice', light: 'bob', created_by: 'alice', moves: [], move_count: 0, to_move: 0,
    turn_started_at: '', mode: 'casual', clock_ms: [0, 0], increment_ms: 0, match_id: null, match_game: null, next_game: null,
    rematch_of: null, rematch_game: null, invited: null, result: { winner: 0, reason: 'wells' }, rating_delta: null,
    created_at: '', updated_at: '2026-12-17T10:00:00Z', ...fields,
  };
}

/** A finished match: alice (A) beat bob (B) 3–1, rated +12 / -12. */
function match(fields: Partial<OnlineMatch> = {}): OnlineMatch {
  return {
    id: 'm1', status: 'finished', player_a: 'alice', player_b: 'bob', a_first_side: 0, games_played: 4, points: [6, 2],
    current_game: 'r4', result: { winner: 'a' }, rating_delta: [12, -12], created_at: '', updated_at: '', ...fields,
  };
}

const names = new Map([['alice', 'alice'], ['bob', 'bob']]);

describe('recent games', () => {
  it('lists each casual game, and each finished match once by its last game', () => {
    const games = [
      game({ id: 'c2' }),
      game({ id: 'r4', mode: 'ranked', match_id: 'm1', match_game: 4 }),
      game({ id: 'r3', mode: 'ranked', match_id: 'm1', match_game: 3, next_game: 'r4' }),
      // A match still going on: its latest finished game has a successor.
      game({ id: 's1', mode: 'ranked', match_id: 'm2', match_game: 1, next_game: 's2' }),
      game({ id: 'c1' }),
    ];
    expect(recentEntries(games, 10).map((g) => g.id)).toEqual(['c2', 'r4', 'c1']);
    expect(recentEntries(games, 2).map((g) => g.id)).toEqual(['c2', 'r4']);
  });

  it('describes casual games and matches from the local player\'s side', () => {
    expect(toRecentItem(game(), null, 'alice', names)).toMatchObject({ mode: 'casual', opponent: 'bob', outcome: 'won', score: null });
    expect(toRecentItem(game(), null, 'bob', names)).toMatchObject({ opponent: 'alice', outcome: 'lost' });
    expect(toRecentItem(game({ result: { winner: null, reason: 'draw' } }), null, 'bob', names)?.outcome).toBe('drawn');

    const last = game({ id: 'r4', mode: 'ranked', match_id: 'm1', match_game: 4, dark: 'bob', light: 'alice' });
    expect(toRecentItem(last, match(), 'alice', names)).toMatchObject({ gameId: 'r4', outcome: 'won', score: '3–1', ratingDelta: 12 });
    expect(toRecentItem(last, match(), 'bob', names)).toMatchObject({ outcome: 'lost', score: '1–3', ratingDelta: -12 });
    expect(toRecentItem(last, match({ points: [5, 5], result: { winner: null } }), 'bob', names)).toMatchObject({ outcome: 'drawn', score: '2½–2½' });
  });

  it('leaves out what it cannot describe', () => {
    expect(toRecentItem(game(), null, 'carol', names)).toBeNull();
    const last = game({ mode: 'ranked', match_id: 'm1' });
    expect(toRecentItem(last, null, 'alice', names)).toBeNull();
    expect(toRecentItem(last, match({ status: 'active', result: null }), 'alice', names)).toBeNull();
  });
});

describe('rematch line', () => {
  it('follows an offer from available to started or closed', () => {
    const over = game();
    expect(rematchState(over, null, 'alice')).toEqual({ kind: 'available' });
    expect(rematchState(over, null, 'carol')).toBeNull();
    expect(rematchState(game({ status: 'active', result: null }), null, 'alice')).toBeNull();
    expect(rematchState(game({ mode: 'ranked', match_id: 'm1', next_game: 'g2' }), null, 'alice')).toBeNull();
    expect(rematchState(game({ light: null }), null, 'alice')).toBeNull();

    const linked = game({ rematch_game: 'x1' });
    // Bob (Light before) offered and plays Dark; Alice's seat is open.
    const offer = game({ id: 'x1', status: 'waiting', result: null, created_by: 'bob', invited: 'alice', dark: 'bob', light: null });
    expect(rematchState(linked, null, 'alice')).toBeNull(); // still loading
    expect(rematchState(linked, offer, 'bob')).toEqual({ kind: 'offered', gameId: 'x1' });
    expect(rematchState(linked, offer, 'alice')).toEqual({ kind: 'invited', gameId: 'x1', side: 1 });
    expect(rematchState(linked, { ...offer, status: 'active', light: 'alice' }, 'alice')).toEqual({ kind: 'started', gameId: 'x1' });
    expect(rematchState(linked, { ...offer, status: 'aborted' }, 'bob')).toEqual({ kind: 'closed' });
  });
});
