/**
 * Ranked matches: a best-of-5 series between two players, played as
 * separate games with colours swapping each game, and decided (and rated)
 * once one player can no longer be caught. (The ranked time control lives in
 * turnClock.ts, next to the casual one.)
 *
 * Pure functions only, shared by the server (which decides what happens when
 * a game ends) and the browser (which shows the score), so the two always
 * agree. Depends only on the rules engine's types.
 */
import type { Player } from '../core';

/** How an online game is played: one unrated game, or one game of a rated match. */
export type GameMode = 'casual' | 'ranked';

/** Games in a ranked match ("best of 5"). */
export const MATCH_GAMES = 5;

/**
 * The break between two games of a match. The next game is created as soon
 * as one ends, but the clock of its first player (Dark) only starts once
 * this break is over or they make their first move, whichever comes first,
 * so nobody loses time reading the result of the last game.
 */
export const BETWEEN_GAMES_MS = 30 * 1000;

/**
 * Points are counted in half-points so they stay whole numbers: a game win
 * is worth 2, a drawn game 1 to each player.
 */
export const WIN_POINTS = 2;

/**
 * Lifecycle of a match. A match only exists once both players are seated
 * (its first game is joined), so it is either being played or decided.
 */
export type MatchStatus = 'active' | 'finished';

/**
 * The two players of a match are named by role, not colour, because colours
 * swap every game: A created the match, B joined it.
 */
export type MatchRole = 'a' | 'b';

/** Result of a finished match. `winner` is null for a drawn match. */
export interface MatchResult {
  winner: MatchRole | null;
}

/** One row of the `matches` table. */
export interface OnlineMatch {
  id: string;
  status: MatchStatus;
  /** The account that created the match (player A); null if that account was deleted. */
  player_a: string | null;
  /** The account that joined it (player B); null if that account was deleted. */
  player_b: string | null;
  /** The colour player A plays in game 1; colours swap every game after that. */
  a_first_side: Player;
  /** Games finished so far (0 to MATCH_GAMES). */
  games_played: number;
  /** Half-points of [A, B]: a game win is 2, a drawn game 1 each. */
  points: [number, number];
  /** Id of the game being played now (or the last one, once the match is over). */
  current_game: string | null;
  result: MatchResult | null;
  /** Rating change applied when the match ended, as [A, B]. */
  rating_delta: [number, number] | null;
  created_at: string;
  updated_at: string;
}

/** The colour player A plays in game `gameNumber` (1-based): their first colour in odd games, the other in even ones. */
export function sideOfA(aFirstSide: Player, gameNumber: number): Player {
  return (gameNumber % 2 === 1 ? aFirstSide : 1 - aFirstSide) as Player;
}

/** The match role of the player sitting on `side` in game `gameNumber`. */
export function roleOnSide(aFirstSide: Player, gameNumber: number, side: Player): MatchRole {
  return sideOfA(aFirstSide, gameNumber) === side ? 'a' : 'b';
}

/** The match role of `userId`, or null if they are not one of the two players. */
export function roleOf(match: Pick<OnlineMatch, 'player_a' | 'player_b'>, userId: string | null | undefined): MatchRole | null {
  if (!userId) return null;
  if (match.player_a === userId) return 'a';
  if (match.player_b === userId) return 'b';
  return null;
}

/** The other player's role. */
export function otherRole(role: MatchRole): MatchRole {
  return role === 'a' ? 'b' : 'a';
}

/** Adds the result of one game (its `winner` colour, or null for a draw) to match points [A, B]. */
export function addGameResult(
  points: readonly [number, number], aFirstSide: Player, gameNumber: number, winner: Player | null,
): [number, number] {
  if (winner === null) return [points[0] + WIN_POINTS / 2, points[1] + WIN_POINTS / 2];
  return roleOnSide(aFirstSide, gameNumber, winner) === 'a'
    ? [points[0] + WIN_POINTS, points[1]]
    : [points[0], points[1] + WIN_POINTS];
}

/**
 * The match result once it is decided, or null if more games are needed.
 * A match is over as soon as the leader is further ahead than the trailing
 * player could make up by winning every remaining game (so 3–0 ends after
 * three games), or after the fifth game. Equal points then is a drawn match.
 */
export function matchOutcome(points: readonly [number, number], gamesPlayed: number): MatchResult | null {
  const remaining = MATCH_GAMES - gamesPlayed;
  const lead = points[0] - points[1];
  if (remaining > 0 && Math.abs(lead) <= remaining * WIN_POINTS) return null;
  return { winner: leaderOf(points) };
}

/** The role with more points, or null when level. */
export function leaderOf(points: readonly [number, number]): MatchRole | null {
  if (points[0] === points[1]) return null;
  return points[0] > points[1] ? 'a' : 'b';
}

/** Formats half-points for display: 3 -> "1½", 1 -> "½", 4 -> "2". */
export function formatPoints(halfPoints: number): string {
  const whole = Math.floor(halfPoints / WIN_POINTS);
  return halfPoints % WIN_POINTS === 0 ? String(whole) : `${whole || ''}½`;
}
