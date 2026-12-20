/**
 * Rewards progress for players who are not signed in: the computer games
 * they finish are counted in this browser's storage, so guests can earn the
 * computer-game items straight away. When a guest signs in, the counts are
 * added to their account once (merge_guest_progress) and cleared here.
 */
import type { AiLevel } from '../ai/client';
import type { GuestProgress } from '../online/backend';
import { readSaved, writeSaved, type KeyValueStore } from '../platform/storage';
import { emptyStats, type RewardStats } from './catalog';

/** Saved-preference name of the guest counters (see platform/storage). */
const GUEST_KEY = 'guest-progress';

/** No games yet. */
function none(): GuestProgress {
  return { games: 0, easy: 0, medium: 0, hard: 0 };
}

/** Reads the guest counters, treating missing or damaged data as zero. */
export function readGuestProgress(store?: KeyValueStore | null): GuestProgress {
  const raw = readSaved(GUEST_KEY, store);
  if (!raw) return none();
  try {
    const parsed = JSON.parse(raw) as Partial<GuestProgress>;
    const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
    return { games: count(parsed.games), easy: count(parsed.easy), medium: count(parsed.medium), hard: count(parsed.hard) };
  } catch {
    return none();
  }
}

/** Counts one finished computer game at `level`; returns the new counters. */
export function addGuestGame(level: AiLevel, won: boolean, store?: KeyValueStore | null): GuestProgress {
  const next = readGuestProgress(store);
  next.games += 1;
  if (won) next[level] += 1;
  writeSaved(GUEST_KEY, JSON.stringify(next), store);
  return next;
}

/** Forgets the guest counters (after they were added to an account). */
export function clearGuestProgress(store?: KeyValueStore | null): void {
  writeSaved(GUEST_KEY, null, store);
}

/** True if the guest has finished at least one computer game. */
export function hasGuestProgress(progress: GuestProgress): boolean {
  return progress.games > 0;
}

/** The guest counters as reward stats (guests have no online games). */
export function guestStats(progress: GuestProgress): RewardStats {
  return {
    ...emptyStats(),
    games_total: progress.games,
    bot_wins_easy: progress.easy,
    bot_wins_medium: progress.medium,
    bot_wins_hard: progress.hard,
  };
}
