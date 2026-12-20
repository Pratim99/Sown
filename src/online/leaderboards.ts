/**
 * The Leaderboards tab's rules, kept free of the DOM and the network so they
 * can be tested on their own:
 *
 * - the boards the tab offers (top rated, most wins, this week's climbers,
 *   win streaks),
 * - ranks that share a place on a tie ("1, 2, 2, 4"),
 * - this week's climbers, added up from the public rating_history rows,
 * - a player's win rate and how many ranked matches they still need to be
 *   listed,
 * - when a win streak earns the flame next to a name.
 *
 * Who is listed at all follows rating.ts: a player appears on the rating and
 * wins boards after LEADERBOARD_MIN_MATCHES rated matches. The climbers board
 * lists anyone who gained rating this week, so a newcomer can show up there
 * from their first ranked match.
 */
import type { Profile } from './protocol';
import { LEADERBOARD_MIN_MATCHES } from './rating';

/** Days counted by the climbers board. */
export const CLIMB_WINDOW_DAYS = 7;

/** The boards on the Leaderboards tab. */
export type BoardKind = 'rating' | 'wins' | 'climbers' | 'streaks';

/** Each board's tab label and the one-line explanation shown under the tabs. */
export const BOARDS: Record<BoardKind, { label: string; blurb: string }> = {
  rating: {
    label: 'Top rated',
    blurb: `Highest rating among players with ${LEADERBOARD_MIN_MATCHES} or more ranked matches.`,
  },
  wins: {
    label: 'Most wins',
    blurb: `Most ranked matches won, among players with ${LEADERBOARD_MIN_MATCHES} or more ranked matches.`,
  },
  climbers: {
    label: 'This week',
    blurb: `Rating gained in ranked matches over the last ${CLIMB_WINDOW_DAYS} days. Anyone can make this list.`,
  },
  streaks: {
    label: 'Streaks',
    blurb: 'Ranked matches won in a row. A drawn or lost match ends a streak.',
  },
};

/** A win streak this long or longer shows a flame next to the player's name. */
export const HOT_STREAK = 3;

/** A player's ranked win streaks (one row of player_stats; see the player stats migration). */
export interface PlayerStats {
  player_id: string;
  /** Ranked matches won in a row, up to now. */
  current_streak: number;
  /** The longest such run ever. */
  best_streak: number;
}

/** True when `streak` earns the flame next to a name. */
export function isHotStreak(streak: number): boolean {
  return streak >= HOT_STREAK;
}

/** One row of rating_history, as read by the tab (see the rating overhaul migration). */
export interface RatingChange {
  player: string;
  rating_before: number;
  rating_after: number;
  /** When the match was rated (ISO 8601). */
  created_at: string;
}

/** A player's rating gain over the climbers window. */
export interface Climb {
  player: string;
  /** Net rating points gained (always positive on the board). */
  gain: number;
  /** Rated matches played in the window. */
  matches: number;
}

/** The start of the climbers window that ends at `now`. */
export function climbWindowStart(now: Date): Date {
  return new Date(now.getTime() - CLIMB_WINDOW_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * Adds up each player's rating changes and returns those who gained,
 * biggest gain first (more matches first on a tie, then by id so the order
 * is stable), at most `limit` of them.
 */
export function climbers(changes: readonly RatingChange[], limit: number): Climb[] {
  const byPlayer = new Map<string, Climb>();
  for (const c of changes) {
    const climb = byPlayer.get(c.player) ?? { player: c.player, gain: 0, matches: 0 };
    climb.gain += c.rating_after - c.rating_before;
    climb.matches += 1;
    byPlayer.set(c.player, climb);
  }
  return [...byPlayer.values()]
    .filter((c) => c.gain > 0)
    .sort((a, b) => b.gain - a.gain || b.matches - a.matches || a.player.localeCompare(b.player))
    .slice(0, limit);
}

/**
 * Ranks for scores already sorted best first, where equal scores share a
 * rank and the next score skips past them: [1500, 1400, 1400, 1300] gives
 * [1, 2, 2, 4] (standard competition ranking, as in sport).
 */
export function sharedRanks(sortedScores: readonly number[]): number[] {
  return sortedScores.map((score, i) => {
    let first = i;
    while (first > 0 && sortedScores[first - 1] === score) first--;
    return first + 1;
  });
}

/** The score a board ranks a profile by. */
export function boardScore(kind: 'rating' | 'wins', p: Profile): number {
  return kind === 'rating' ? p.rating : p.wins;
}

/** Matches won as a whole percentage of rated matches played (0 with none played). */
export function winRate(p: Pick<Profile, 'wins' | 'games_played'>): number {
  return p.games_played === 0 ? 0 : Math.round((100 * p.wins) / p.games_played);
}

/** Ranked matches a player still needs before the rating and wins boards list them (0 once listed). */
export function matchesUntilListed(p: Pick<Profile, 'games_played'>): number {
  return Math.max(0, LEADERBOARD_MIN_MATCHES - p.games_played);
}

/** A player's record as "W–L–D", e.g. "12–5–1". */
export function recordText(p: Pick<Profile, 'wins' | 'losses' | 'draws'>): string {
  return `${p.wins}–${p.losses}–${p.draws}`;
}
