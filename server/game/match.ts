/**
 * What happens to a ranked match when one of its games ends: the new score,
 * whether the match is decided, and if not, the next game (colours swapped,
 * fresh clocks). A pure function of the match and the finished game, so it is
 * tested without a database; the store applies the plan atomically together
 * with the game's final move (commit_game_change in supabase/migrations).
 */
import type { Player } from '../../src/core';
import { BETWEEN_GAMES_MS, addGameResult, leaderOf, matchOutcome, otherRole, sideOfA, type MatchResult, type MatchRole, type OnlineMatch } from '../../src/shared/match';
import type { OnlineGame, OnlineResult } from '../../src/shared/protocol';
import { matchScore } from '../../src/shared/rating';
import { TIME_CONTROLS } from '../../src/shared/turnClock';

/** The next game of a match, created already active by the store. */
export interface NextGame {
  dark: string;
  light: string;
  /** Both players' starting clocks, [dark, light] in milliseconds. */
  clock_ms: [number, number];
  increment_ms: number;
  /** How long after it is created the first player's clock starts (BETWEEN_GAMES_MS). */
  start_delay_ms: number;
}

/** The change to a match when one of its games ends. */
export interface MatchUpdate {
  /** Half-points of [A, B] after this game. */
  points: [number, number];
  /** Games finished, including this one. */
  games_played: number;
  /** The match result if this game decided it, else null. */
  result: MatchResult | null;
  /**
   * Player A's rating score for the decided match (0 to 1, see matchScore in
   * src/shared/rating.ts), or null while the match goes on.
   */
  score: number | null;
  /** The game to play next, or null when the match is over. */
  next: NextGame | null;
}

/**
 * Plans the match update after ranked game `game` ends with `result`.
 * `concededBy` is set when a player resigned the whole match rather than just
 * this game: they lose this game and the match. A match whose player's
 * account was deleted cannot go on, so it ends on the current score.
 */
export function planMatchUpdate(
  match: OnlineMatch, game: Pick<OnlineGame, 'match_game'>, result: OnlineResult, concededBy: MatchRole | null = null,
): MatchUpdate {
  const gameNumber = game.match_game ?? match.games_played + 1;
  const points = addGameResult(match.points, match.a_first_side, gameNumber, result.winner);
  let outcome = matchOutcome(points, gameNumber);
  if (concededBy) outcome = { winner: otherRole(concededBy) };
  else if (!outcome && (!match.player_a || !match.player_b)) outcome = { winner: leaderOf(points) };
  return {
    points,
    games_played: gameNumber,
    result: outcome,
    score: outcome ? matchScore(points, outcome, concededBy !== null) : null,
    next: outcome ? null : nextGame(match, gameNumber + 1),
  };
}

/** The seats and clocks of game `gameNumber` of `match` (both players must still exist). */
function nextGame(match: OnlineMatch, gameNumber: number): NextGame {
  const aSide: Player = sideOfA(match.a_first_side, gameNumber);
  const a = match.player_a!;
  const b = match.player_b!;
  const { baseMs, incrementMs } = TIME_CONTROLS.ranked;
  return {
    dark: aSide === 0 ? a : b,
    light: aSide === 0 ? b : a,
    clock_ms: [baseMs, baseMs],
    increment_ms: incrementMs,
    start_delay_ms: BETWEEN_GAMES_MS,
  };
}
