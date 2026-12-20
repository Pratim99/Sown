/**
 * How ranked matches change ratings: Elo, rated once per best-of-5 match.
 *
 * - A match is scored by its margin, not just who won: the winner's score is
 *   their share of the match points, so 3–0 is 1.0, 3–1 is 0.75 and 3–2 is
 *   0.6. A drawn match is 0.5. A match won because the other player
 *   conceded or abandoned it scores 1.0 for the winner, whatever the points.
 * - Each player moves by their own K-factor: new players (fewer than
 *   PROVISIONAL_MATCHES rated matches) move fast so they reach their level
 *   quickly; established players move half as much, so one match does not
 *   swing a rating built over many.
 * - Ratings never fall below RATING_FLOOR.
 *
 * The database applies the change atomically when a match ends (rate_match
 * in supabase/migrations/20261217000000_rating_overhaul.sql), from the score
 * the game server works out here (matchScore). The SQL function repeats the
 * K-factors and the floor; keep both in step. The browser uses the
 * thresholds below to mark provisional ratings and fill the leaderboard.
 */
import type { MatchResult } from './match';

/** Rating every new account starts with. */
export const START_RATING = 1200;

/** Rated matches a player needs before their rating counts as established. */
export const PROVISIONAL_MATCHES = 10;

/** K-factor while a rating is provisional (fewer than PROVISIONAL_MATCHES matches). */
export const PROVISIONAL_K = 40;

/** K-factor once a rating is established. */
export const ESTABLISHED_K = 20;

/** No rating falls below this. */
export const RATING_FLOOR = 100;

/** Rated matches a player needs before they appear on the leaderboard. */
export const LEADERBOARD_MIN_MATCHES = 5;

/** The K-factor of a player who has finished `ratedMatches` rated matches. */
export function kFactor(ratedMatches: number): number {
  return ratedMatches < PROVISIONAL_MATCHES ? PROVISIONAL_K : ESTABLISHED_K;
}

/** Elo's expected score (0 to 1) for a player rated `a` against one rated `b`. */
export function expectedScore(a: number, b: number): number {
  return 1 / (1 + 10 ** ((b - a) / 400));
}

/**
 * Player A's score in a finished match, from 0 (B won everything) to 1 (A
 * won everything): A's share of the points, or the full 1 or 0 when the
 * loser conceded or abandoned the match (`conceded`).
 */
export function matchScore(points: readonly [number, number], result: MatchResult, conceded: boolean): number {
  if (result.winner === null) return 0.5;
  if (conceded) return result.winner === 'a' ? 1 : 0;
  const total = points[0] + points[1];
  // A decided match always has points; this guards a malformed row.
  return total === 0 ? (result.winner === 'a' ? 1 : 0) : points[0] / total;
}

/**
 * The rating change of a player rated `rating` with `ratedMatches` matches
 * behind them, who scored `score` against an opponent rated `opponent`.
 * Rounded to whole points and never taking the rating below RATING_FLOOR.
 */
export function ratingChange(rating: number, ratedMatches: number, opponent: number, score: number): number {
  const delta = Math.round(kFactor(ratedMatches) * (score - expectedScore(rating, opponent)));
  return Math.max(RATING_FLOOR, rating + delta) - rating;
}

/** True while a player's rating is still provisional. */
export function isProvisional(ratedMatches: number): boolean {
  return ratedMatches < PROVISIONAL_MATCHES;
}

/** A rating for display, with "?" while it is provisional, e.g. "1216?". */
export function formatRating(rating: number, ratedMatches: number): string {
  return isProvisional(ratedMatches) ? `${rating}?` : String(rating);
}
