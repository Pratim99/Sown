/**
 * Leaving a game: a player who stops using the page during their own turn
 * (no mouse, touch or key for 2 minutes, or the tab closed) is counted as
 * having left, and their opponent may end the game in their favour instead
 * of waiting for the whole clock to run down. In a ranked match, leaving
 * forfeits the whole match, so the rating goes to the player who stayed.
 *
 * How it is measured: while a player is using the page, their browser tells
 * the server every few seconds ("activity", stored per game and player).
 * The server counts a player to move as gone once neither that report nor
 * the start of their turn is recent (idleSinceMs below). Thinking without
 * touching anything for 2 minutes counts as leaving too, so the browser
 * warns the player well before.
 *
 * Pure values and functions, shared by the server and the browser, like
 * turnClock.ts.
 */
import type { OnlineGame } from './protocol';

/** A player idle this long during their own turn has left the game. */
export const IDLE_LIMIT_MS = 2 * 60 * 1000;

/** While a player is using the page, their browser reports activity at most this often. */
export const ACTIVITY_REPORT_MS = 10 * 1000;

/** The browser warns a player to move or touch the page once they have been idle this long in their turn. */
export const IDLE_WARNING_MS = 90 * 1000;

/**
 * How long the server waits after the last activity it heard of before it
 * agrees a player has left. Reports are up to ACTIVITY_REPORT_MS apart and
 * take a moment to arrive, so it allows for both on top of IDLE_LIMIT_MS:
 * nobody is counted as gone sooner than 2 minutes after they last touched the page.
 */
export const SERVER_IDLE_LIMIT_MS = IDLE_LIMIT_MS + ACTIVITY_REPORT_MS + 5_000;

/**
 * Milliseconds the player to move has been idle at time `now`: since the
 * later of the start of their turn and their last reported activity
 * (`activeAt`, ISO time, or null if never reported in this game).
 */
export function idleSinceMs(game: Pick<OnlineGame, 'turn_started_at'>, activeAt: string | null, now: number): number {
  const turnStart = Date.parse(game.turn_started_at);
  const active = activeAt ? Date.parse(activeAt) : -Infinity;
  return now - Math.max(turnStart, active);
}

/** True if the player to move counts as having left the game at time `now` (server-side check). */
export function hasLeft(game: Pick<OnlineGame, 'turn_started_at'>, activeAt: string | null, now: number): boolean {
  return idleSinceMs(game, activeAt, now) > SERVER_IDLE_LIMIT_MS;
}

/**
 * True once the turn has run long enough that the player to move could have
 * left, so their opponent's browser starts asking the server. The server
 * checks the activity it heard and refuses early asks.
 */
export function mayHaveLeft(game: Pick<OnlineGame, 'turn_started_at'>, now: number): boolean {
  return now - Date.parse(game.turn_started_at) > SERVER_IDLE_LIMIT_MS;
}
