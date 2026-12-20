/**
 * The clocks of online games, like a chess clock with an increment (Fischer):
 * each player gets a bank of thinking time for the whole game, it runs only
 * during their own turns (placement and sow), and every sow that ends one of
 * their turns adds a few seconds back.
 *
 * - Casual games: 15 minutes each, plus 10 seconds per turn.
 * - Ranked games (each game of a best-of-5 match): 10 minutes each, plus 5
 *   seconds per turn.
 *
 * The game server enforces the clock (playMove refuses a late move, and
 * server/game/timeout.ts ends a game whose clock ran out); the database
 * charges the time used when a sow ends a turn (commit_game_change). The
 * browser shows both clocks and asks the server to end a game once the
 * player to move has run out. Shared by both sides, like protocol.ts.
 */
import type { Player } from '../core';
import type { GameMode } from './match';
import type { OnlineGame } from './protocol';

/** A time control: the bank each player starts a game with, and what each finished turn adds. */
export interface TimeControl {
  /** Thinking time each player starts the game with, in milliseconds. */
  baseMs: number;
  /** Time added to a player's bank after each of their turns, in milliseconds. */
  incrementMs: number;
}

/** The time control of each kind of online game. */
export const TIME_CONTROLS: Record<GameMode, TimeControl> = {
  casual: { baseMs: 15 * 60 * 1000, incrementMs: 10 * 1000 },
  ranked: { baseMs: 10 * 60 * 1000, incrementMs: 5 * 1000 },
};

/**
 * Extra seconds the server allows past an empty clock before it counts a
 * player as out of time, so a move sent in the last second is not lost to
 * network delay.
 */
export const CLOCK_GRACE_SECONDS = 5;

/** The game fields the clock is worked out from. */
export type ClockFields = Pick<OnlineGame, 'turn_started_at' | 'clock_ms' | 'to_move'>;

/**
 * Milliseconds left on `side`'s clock at time `now` (negative once it has
 * run out). The stored bank is as of the start of the current turn, so the
 * player to move has also used up the time since then. A turn can start in
 * the future (the break between games of a match, BETWEEN_GAMES_MS in
 * match.ts); until then nothing is used up.
 */
export function timeLeft(game: ClockFields, side: Player, now: number): number {
  const bank = game.clock_ms[side];
  return side === game.to_move ? bank - Math.max(0, now - Date.parse(game.turn_started_at)) : bank;
}

/**
 * Milliseconds until the clock of the player to move starts, or 0 once it is
 * running. Only the first turn of a match's later games starts in the
 * future; a first move starts it at once.
 */
export function clockStartsInMs(game: Pick<ClockFields, 'turn_started_at'>, now: number): number {
  return Math.max(0, Date.parse(game.turn_started_at) - now);
}

/** Milliseconds left on the clock of the player to move at time `now`. */
export function turnTimeLeft(game: ClockFields, now: number): number {
  return timeLeft(game, game.to_move, now);
}

/** True once the player to move has used up their clock plus the grace period. */
export function turnTimedOut(game: ClockFields, now: number): boolean {
  return turnTimeLeft(game, now) < -CLOCK_GRACE_SECONDS * 1000;
}

/** Formats a clock reading as "m:ss" (rounded up, never below 0:00), e.g. 61_000 -> "1:01". */
export function formatClock(ms: number): string {
  const secs = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

/** Describes a time control the way players say it, e.g. "10+5" (minutes + seconds per turn). */
export function describeTimeControl(tc: TimeControl): string {
  return `${tc.baseMs / 60_000}+${tc.incrementMs / 1000}`;
}
