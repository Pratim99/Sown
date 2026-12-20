/**
 * Monthly seasons: each calendar month (UTC) is a season whose board ranks
 * players by the rating they gained in ranked matches that month. Elo itself
 * never resets. The top TROPHY_PLACES of each finished season keep a trophy.
 *
 * The database does the counting (rating_gains and season_trophies in
 * supabase/migrations/20261218040000_seasons.sql) and repeats the two
 * thresholds below; keep both in step. This module only works out dates
 * and labels.
 */

import type { Gain } from './leaderboards';

/** Rated matches a player needs in a month to place in its season. */
export const SEASON_MIN_MATCHES = 3;

/** Places of a finished season that earn a trophy. */
export const TROPHY_PLACES = 3;

/** One season: the month it covers. */
export interface Season {
  /** First moment of the month, UTC. */
  start: Date;
  /** First moment of the next month, UTC (exclusive end). */
  end: Date;
  /** "December 2026". */
  name: string;
}

/** A trophy from a finished season (one row of season_trophies). */
export interface Trophy {
  player: string;
  /** First day of the season's month, "YYYY-MM-DD". */
  season: string;
  /** 1, 2 or 3. */
  place: number;
}

/** The season that contains `when`. */
export function seasonOf(when: Date): Season {
  const start = new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth(), 1));
  const end = new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth() + 1, 1));
  return { start, end, name: monthName(start) };
}

/** Whole days left in `season` at `now`, counting a part day as a day ("ends in 1 day" on its last day). */
export function daysLeft(season: Season, now: Date): number {
  return Math.max(0, Math.ceil((season.end.getTime() - now.getTime()) / 86_400_000));
}

/** "1st", "2nd", "3rd", "4th"… */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

/** A trophy's description, e.g. "1st in the November 2026 season". */
export function trophyText(trophy: Trophy): string {
  return `${ordinal(trophy.place)} in the ${monthName(new Date(`${trophy.season}T00:00:00Z`))} season`;
}

/** The best trophy of a list (lowest place, then most recent), or null. */
export function bestTrophy(trophies: readonly Trophy[]): Trophy | null {
  let best: Trophy | null = null;
  for (const t of trophies) {
    if (!best || t.place < best.place || (t.place === best.place && t.season > best.season)) best = t;
  }
  return best;
}

/** A player's entry in the current season. */
export interface SeasonEntry {
  gain: number;
  matches: number;
  /** Place among players with SEASON_MIN_MATCHES this month, or null while they have fewer. */
  place: number | null;
}

/**
 * The player's season entry: their gain and matches this month, with their
 * place among players who have played SEASON_MIN_MATCHES (null place while
 * they have played fewer). Null if they have no rated match this month.
 */
export function seasonStanding(gains: readonly Gain[], playerId: string): SeasonEntry | null {
  const mine = gains.find((g) => g.player === playerId);
  if (!mine) return null;
  if (mine.matches < SEASON_MIN_MATCHES) return { gain: mine.gain, matches: mine.matches, place: null };
  // rating_gains ranked everyone with 1+ matches; re-rank among those who qualify.
  const ahead = gains.filter((g) => g.matches >= SEASON_MIN_MATCHES && g.gain > mine.gain).length;
  return { gain: mine.gain, matches: mine.matches, place: ahead + 1 };
}

/** "December 2026" for the month that contains `date` (UTC). */
function monthName(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
