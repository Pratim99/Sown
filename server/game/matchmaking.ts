/**
 * Matchmaking on the server: "find me an opponent" for casual games and
 * ranked matches, as an alternative to invite links.
 *
 * A player looking for a game sends `seek` every few seconds. Each call
 * keeps their place in the queue (a heartbeat) and tries to pair them with a
 * waiting player using the rules in src/shared/matchmaking.ts (first come,
 * first served for casual; closest Elo rating within a range that widens with
 * waiting for ranked). Pairing is one atomic database step that checks both
 * players are still waiting, creates the game (and, for ranked, its match)
 * with random colours, and hands the game to both players: the caller gets it
 * in the reply, the other player through a live update and their next `seek`.
 *
 * Guards against abuse: a player can never be paired with themselves, holds
 * at most one place in the queue, cannot look for a ranked match while one of
 * theirs is still being played, and cannot pile up games they are not
 * playing. Requests are also rate-limited (see rateLimit.ts).
 *
 * Storage is reached through the QueueStore interface, so the logic is
 * unit-tested with an in-memory queue and runs on Supabase unchanged.
 */
import type { Player } from '../../src/core';
import type { GameMode } from '../../src/shared/match';
import {
  CANDIDATE_LIMIT, MAX_ACTIVE_GAMES_TO_SEEK, STALE_AFTER_MS, pickOpponent, rangeOf, seekStatus,
  type QueueEntry, type SeekStatus,
} from '../../src/shared/matchmaking';
import type { OnlineGame } from '../../src/shared/protocol';
import { TIME_CONTROLS } from '../../src/shared/turnClock';
import { ServiceError, secureRandom, type Clock, type GameStore, type RandomSource } from './service';

/** The game two queued players are put into. */
export interface PairSpec {
  mode: GameMode;
  /** The colour the caller plays (in game 1, for a ranked match); the other player gets the other one. */
  callerSide: Player;
  /** Both players' starting clocks, [dark, light] in milliseconds. */
  clock_ms: [number, number];
  increment_ms: number;
}

/** Persistence for the queue. Every method is a single atomic operation. */
export interface QueueStore {
  /** The player's queue entry (waiting, or paired but not yet collected), or null. */
  getEntry(userId: string): Promise<QueueEntry | null>;
  /**
   * Puts the player in the queue for `mode` with their current rating, or
   * refreshes their heartbeat if they are already waiting for `mode` and were
   * heard from within `staleAfterMs` (then they keep their place and their
   * waiting time). An entry that is already paired is returned unchanged.
   */
  enter(userId: string, mode: GameMode, staleAfterMs: number): Promise<QueueEntry>;
  /**
   * Other players waiting for `me.mode`, heard from within `staleAfterMs`,
   * with a rating in [minRating, maxRating] (null: no bound), longest
   * waiting first, at most `limit`.
   */
  candidates(
    me: QueueEntry, minRating: number | null, maxRating: number | null, staleAfterMs: number, limit: number,
  ): Promise<QueueEntry[]>;
  /**
   * Pairs the caller with `otherId` if both are still waiting for
   * `spec.mode`: creates the active game (and a ranked match, whose player A
   * is whoever waited longer), removes the caller's entry and marks the
   * other's with the game. Returns null, changing nothing, if either has left
   * or been paired meanwhile.
   */
  pair(callerId: string, otherId: string, spec: PairSpec): Promise<OnlineGame | null>;
  /**
   * Removes the player's entry if its game is `gameId` (null: if they are
   * still waiting). Returns true if an entry was removed.
   */
  remove(userId: string, gameId: string | null): Promise<boolean>;
  /** The modes of the player's active games, one per game. */
  activeGameModes(userId: string): Promise<GameMode[]>;
}

/** The reply to a matchmaking request: the game once paired, or the search's status (null: not searching). */
export type SeekOutcome = { game: OnlineGame } | { seeking: SeekStatus | null };

/**
 * Hands a paired player their game: removes their entry and returns the game
 * if it is still being played. Returns null (after clearing a stale entry)
 * when there is nothing to hand over.
 */
async function collect(games: GameStore, queue: QueueStore, userId: string): Promise<OnlineGame | null> {
  const entry = await queue.getEntry(userId);
  if (!entry?.game_id) return null;
  await queue.remove(userId, entry.game_id);
  const game = await games.getGame(entry.game_id);
  return game?.status === 'active' ? game : null;
}

/** Refuses a search that would let a player pile up games (or ranked matches) they cannot play at once. */
async function checkCanSeek(queue: QueueStore, userId: string, mode: GameMode): Promise<void> {
  const active = await queue.activeGameModes(userId);
  if (mode === 'ranked' && active.includes('ranked')) {
    throw new ServiceError('conflict', 'Finish your ranked match in progress before looking for another one.');
  }
  if (active.length >= MAX_ACTIVE_GAMES_TO_SEEK) {
    throw new ServiceError('conflict', `You already have ${active.length} games in progress. Finish one before looking for another.`);
  }
}

/**
 * Looks for an opponent for `userId` in `mode`: joins the queue (or checks
 * in), then tries to pair with the best waiting player. Returns the game as
 * soon as the player is paired, by this call or by another player's.
 */
export async function seek(
  games: GameStore, queue: QueueStore, userId: string, mode: GameMode,
  random: RandomSource = secureRandom, now: Clock = Date.now,
): Promise<SeekOutcome> {
  // Someone may have paired with us since our last check-in.
  const waiting = await collect(games, queue, userId);
  if (waiting) return { game: waiting };
  await checkCanSeek(queue, userId, mode);

  let me = await queue.enter(userId, mode, STALE_AFTER_MS);
  if (me.game_id) {
    // Paired in the moment since the check above.
    const game = await collect(games, queue, userId);
    if (game) return { game };
    me = await queue.enter(userId, mode, STALE_AFTER_MS);
  }

  const t = now();
  const range = rangeOf(me, t);
  const candidates = await queue.candidates(
    me, range === null ? null : me.rating - range, range === null ? null : me.rating + range, STALE_AFTER_MS, CANDIDATE_LIMIT,
  );
  const other = pickOpponent(me, candidates, t);
  if (other) {
    const { baseMs, incrementMs } = TIME_CONTROLS[mode];
    const spec: PairSpec = { mode, callerSide: random() < 0.5 ? 0 : 1, clock_ms: [baseMs, baseMs], increment_ms: incrementMs };
    const game = await queue.pair(userId, other.user_id, spec);
    if (game) return { game };
    // Lost a race: the other player left or was taken, or someone paired with us first.
    const ours = await collect(games, queue, userId);
    if (ours) return { game: ours };
  }
  return { seeking: seekStatus(me, t) };
}

/**
 * Stops looking for an opponent. If a pairing got there first, the player is
 * given the game instead, so a game is never left with an absent player who
 * thinks they cancelled.
 */
export async function unseek(games: GameStore, queue: QueueStore, userId: string): Promise<SeekOutcome> {
  if (await queue.remove(userId, null)) return { seeking: null };
  const game = await collect(games, queue, userId);
  return game ? { game } : { seeking: null };
}
