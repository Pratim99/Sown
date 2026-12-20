/**
 * Matchmaking: who may be paired with whom when players ask the server to
 * "find an opponent" instead of sending an invite link.
 *
 * Players wait in a queue per game type. Casual players are paired first
 * come, first served. Ranked players are paired by Elo rating, the way chess
 * sites do it: at first only with someone close to their own rating, then
 * with a range that widens the longer they wait, until after a minute anyone
 * in the ranked queue will do. Two players are paired only when each is
 * inside the other's range, so a newcomer with a narrow range is not pushed
 * onto someone far away just because that person has waited long.
 *
 * A waiting browser repeats its request every few seconds (a heartbeat);
 * that keeps its place and runs the pairing again with the wider range. A
 * player whose heartbeat stops (closed tab, lost connection) is left out of
 * pairing, so nobody is matched with someone who has gone.
 *
 * Pure functions only, shared by the server (which pairs) and the browser
 * (which shows the current range), like protocol.ts.
 */
import type { GameMode } from './match';

/** One player waiting in the queue, as the server stores it. */
export interface QueueEntry {
  user_id: string;
  mode: GameMode;
  /** The player's rating when they started waiting. */
  rating: number;
  /** When the player started waiting (ISO time). */
  joined_at: string;
  /** When the player's browser last checked in (ISO time). */
  seen_at: string;
  /** The game the player was paired into, until their browser collects it; null while waiting. */
  game_id: string | null;
}

/** What a waiting player's browser is told about their search. */
export interface SeekStatus {
  mode: GameMode;
  /** The rating the search uses. */
  rating: number;
  /** How long the player has waited so far, in milliseconds. */
  waitedMs: number;
  /** How far from their rating an opponent may be right now, or null for any rating (and in casual). */
  range: number | null;
}

/** How often a waiting browser checks in with the server, in milliseconds. */
export const HEARTBEAT_MS = 5_000;

/** A waiting player not heard from for this long is left out of pairing (and starts over when they return). */
export const STALE_AFTER_MS = 15_000;

/** How the ranked rating range grows while a player waits. */
export const RATING_RANGE = {
  /** Range at the start: opponents within this many points. */
  start: 100,
  /** Points added every `stepMs` of waiting. */
  step: 50,
  /** How often the range grows, in milliseconds. */
  stepMs: 5_000,
  /** After this long, any ranked opponent will do. */
  anyAfterMs: 60_000,
} as const;

/** Most active games a player may have and still look for another one. */
export const MAX_ACTIVE_GAMES_TO_SEEK = 3;

/** How many waiting players the server considers in one pairing attempt. */
export const CANDIDATE_LIMIT = 50;

/**
 * How far from their own rating a ranked player who has waited `waitedMs`
 * will accept an opponent: 100 points at first, 50 more every 5 seconds,
 * any rating after a minute (null).
 */
export function ratingRange(waitedMs: number): number | null {
  if (waitedMs >= RATING_RANGE.anyAfterMs) return null;
  const steps = Math.floor(Math.max(0, waitedMs) / RATING_RANGE.stepMs);
  return RATING_RANGE.start + steps * RATING_RANGE.step;
}

/** Milliseconds `entry` has been waiting at time `now`. */
export function waitedMs(entry: Pick<QueueEntry, 'joined_at'>, now: number): number {
  return Math.max(0, now - Date.parse(entry.joined_at));
}

/** The range `entry` accepts at time `now` (null: any rating). Casual searches ignore ratings. */
export function rangeOf(entry: Pick<QueueEntry, 'mode' | 'joined_at'>, now: number): number | null {
  return entry.mode === 'ranked' ? ratingRange(waitedMs(entry, now)) : null;
}

/** True if `range` (null: unlimited) accepts a rating `gap` points away. */
function accepts(range: number | null, gap: number): boolean {
  return range === null || gap <= range;
}

/**
 * True if `a` and `b` may be paired at time `now`: two different players,
 * both still waiting for the same kind of game, both heard from recently,
 * and (ranked) each inside the other's rating range.
 */
export function canPair(a: QueueEntry, b: QueueEntry, now: number): boolean {
  if (a.user_id === b.user_id || a.mode !== b.mode) return false;
  if (a.game_id !== null || b.game_id !== null) return false;
  if (now - Date.parse(a.seen_at) > STALE_AFTER_MS || now - Date.parse(b.seen_at) > STALE_AFTER_MS) return false;
  const gap = Math.abs(a.rating - b.rating);
  return accepts(rangeOf(a, now), gap) && accepts(rangeOf(b, now), gap);
}

/**
 * Picks the opponent for `me` among `candidates` at time `now`, or null if
 * nobody fits yet. Casual: whoever has waited longest. Ranked: the closest
 * rating, and among equals whoever has waited longest.
 */
export function pickOpponent(me: QueueEntry, candidates: readonly QueueEntry[], now: number): QueueEntry | null {
  const fits = candidates.filter((c) => canPair(me, c, now));
  if (fits.length === 0) return null;
  const gap = (c: QueueEntry) => (me.mode === 'ranked' ? Math.abs(c.rating - me.rating) : 0);
  return fits.reduce((best, c) => {
    const d = gap(c) - gap(best);
    if (d !== 0) return d < 0 ? c : best;
    return Date.parse(c.joined_at) < Date.parse(best.joined_at) ? c : best;
  });
}

/** The status shown to a player still waiting as `entry` at time `now`. */
export function seekStatus(entry: QueueEntry, now: number): SeekStatus {
  return { mode: entry.mode, rating: entry.rating, waitedMs: waitedMs(entry, now), range: rangeOf(entry, now) };
}
