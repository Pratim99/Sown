/**
 * What the online card shows about games that are over: the lobby's list of
 * recent games and matches, and the rematch line under a finished game.
 * Pure functions of rows already loaded, so they are unit-tested without a
 * backend (tests/online/history.test.ts).
 */
import type { Player } from '../../core';
import { formatPoints, roleOf, type GameMode, type OnlineMatch } from '../../online/match';
import { sideOf, type OnlineGame } from '../../online/protocol';

/** How a recent game or match ended for the local player. */
export type Outcome = 'won' | 'lost' | 'drawn';

/** One line of the lobby's "Recent games": a casual game, or a whole ranked match. */
export interface RecentItem {
  /** The game to open: the casual game, or the last game of the match. */
  gameId: string;
  mode: GameMode;
  /** The opponent's username, or null if unknown (e.g. a deleted account). */
  opponent: string | null;
  outcome: Outcome;
  /** Ranked only: the final score from the local player's side, e.g. "3–1". */
  score: string | null;
  /** Ranked only: the local player's rating change, or null if the match was unrated. */
  ratingDelta: number | null;
  /** When it ended (ISO time). */
  endedAt: string;
}

/**
 * The rematch after a finished game, as the local player sees it:
 * - available: they may offer one;
 * - offered: they offered one and the opponent has not answered;
 * - invited: the opponent offered one, in which the local player plays `side`;
 * - started: it is being played (or is over);
 * - closed: it was declined or withdrawn.
 */
export type RematchState =
  | { kind: 'available' }
  | { kind: 'offered'; gameId: string }
  | { kind: 'invited'; gameId: string; side: Player }
  | { kind: 'started'; gameId: string }
  | { kind: 'closed' };

/**
 * Picks the entries of the recent list from finished games, most recent
 * first: each casual game, and each ranked match once (by its latest game).
 * Games of matches that are still going on are left out.
 */
export function recentEntries(games: readonly OnlineGame[], limit: number): OnlineGame[] {
  const seen = new Set<string>();
  const picked: OnlineGame[] = [];
  for (const game of games) {
    const key = game.match_id ?? game.id;
    if (seen.has(key)) continue;
    seen.add(key);
    // A match whose latest finished game has a successor is still being played.
    if (game.next_game) continue;
    picked.push(game);
    if (picked.length === limit) break;
  }
  return picked;
}

/**
 * The recent-list line for `game` (a finished casual game, or the last game
 * of ranked match `match`) as seen by `me`. Returns null when it cannot be
 * described: `me` did not play, or the match row is missing or unfinished.
 */
export function toRecentItem(
  game: OnlineGame, match: OnlineMatch | null, me: string, names: ReadonlyMap<string, string>,
): RecentItem | null {
  const side = sideOf(game, me);
  if (side === null) return null;
  const opponentId = side === 0 ? game.light : game.dark;
  const opponent = opponentId ? names.get(opponentId) ?? null : null;
  const base = { gameId: game.id, mode: game.mode, opponent, endedAt: game.updated_at };

  if (game.mode !== 'ranked') {
    const winner = game.result?.winner ?? null;
    const outcome: Outcome = winner === null ? 'drawn' : winner === side ? 'won' : 'lost';
    return { ...base, outcome, score: null, ratingDelta: null };
  }
  const role = match ? roleOf(match, me) : null;
  if (!match || !role || match.status !== 'finished' || !match.result) return null;
  const mine = role === 'a' ? 0 : 1;
  const winner = match.result.winner;
  const outcome: Outcome = winner === null ? 'drawn' : winner === role ? 'won' : 'lost';
  return {
    ...base,
    outcome,
    score: `${formatPoints(match.points[mine])}–${formatPoints(match.points[1 - mine])}`,
    ratingDelta: match.rating_delta ? match.rating_delta[mine] : null,
  };
}

/**
 * The rematch line under finished game `game` for `me`, given its rematch
 * game (`rematch`, null while there is none or it is loading). Null when no
 * rematch applies: `me` did not play, the game is not over, a ranked match
 * goes on, or the opponent's account is gone.
 */
export function rematchState(game: OnlineGame, rematch: OnlineGame | null, me: string | null | undefined): RematchState | null {
  const side = sideOf(game, me);
  if (side === null || game.status !== 'finished' || game.next_game) return null;
  if (!game.rematch_game) return (side === 0 ? game.light : game.dark) ? { kind: 'available' } : null;
  if (!rematch || rematch.id !== game.rematch_game) return null;
  if (rematch.status === 'aborted') return { kind: 'closed' };
  if (rematch.status !== 'waiting') return { kind: 'started', gameId: rematch.id };
  if (rematch.created_by === me) return { kind: 'offered', gameId: rematch.id };
  return { kind: 'invited', gameId: rematch.id, side: rematch.dark === null ? 0 : 1 };
}
