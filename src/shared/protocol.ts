/**
 * The contract between the browser and the `game` server function: the shape
 * of a stored game, the requests the browser may send, the replies it gets,
 * and helpers both sides use to read untrusted JSON safely.
 *
 * Shared by src/online (browser) and server/ (Supabase Edge Function), so the
 * two can never drift apart. Depends only on the rules engine.
 */
import {
  DIRECTIONS, applyMove, newGame, type GameResult, type GameState, type Move, type Player, type WinReason,
} from '../core';
import type { GameMode } from './match';
import type { SeekStatus } from './matchmaking';

/** Lifecycle of an online game. */
export type GameStatus = 'waiting' | 'active' | 'finished' | 'aborted';

/**
 * How an online game ended: any rules-engine reason, a resignation, a
 * player's clock running out, or a player leaving (idle for 2 minutes in
 * their turn, see presence.ts).
 */
export type OnlineWinReason = WinReason | 'resign' | 'timeout' | 'abandon';

/** Result of a finished online game. `winner` is null only for a draw. */
export interface OnlineResult {
  winner: Player | null;
  reason: OnlineWinReason;
}

/** One row of the `games` table, exactly as the database returns it. */
export interface OnlineGame {
  id: string;
  /**
   * Six-character invite code, e.g. "K7Q2ZP". Private to the players seated
   * in the game: browsers cannot read it from the table or from live
   * updates, so there it is '' unless the backend fetched it for a seated
   * player of a waiting game (see invite_code in supabase/migrations).
   */
  code: string;
  status: GameStatus;
  /** Account id seated as Dark (moves first), or null while the seat is open. */
  dark: string | null;
  /** Account id seated as Light, or null while the seat is open. */
  light: string | null;
  /** Account id that created the game, or null once that account has been deleted. */
  created_by: string | null;
  /** Every half-move played so far, in order. */
  moves: Move[];
  move_count: number;
  to_move: Player;
  /** When the current player's turn began (ISO time); their clock runs from here. */
  turn_started_at: string;
  /** Casual (one unrated game) or ranked (one game of a best-of-5 match). */
  mode: GameMode;
  /**
   * Each player's remaining thinking time, [dark, light] in milliseconds, as
   * of turn_started_at (the player to move has been using theirs up since
   * then). See turnClock.ts.
   */
  clock_ms: [number, number];
  /** Time added to a player's clock after each of their turns, in milliseconds. */
  increment_ms: number;
  /** Ranked games only: the match this game belongs to, and its number in it (1 to 5). */
  match_id: string | null;
  match_game: number | null;
  /** Ranked games only: the match's next game, set when this one ends and the match goes on. */
  next_game: string | null;
  /**
   * Rematches (see server/game/rematch.ts). A rematch offer is a waiting
   * game with no invite code that only `invited` may join. `rematch_of` is
   * the finished game it follows; that game's `rematch_game` points back at
   * the offer, so both players' screens learn of it.
   */
  rematch_of: string | null;
  rematch_game: string | null;
  invited: string | null;
  result: OnlineResult | null;
  /**
   * Rating change applied at the end, as [dark, light]. Only games from
   * before ranked matches carry one: casual games are unrated, and a ranked
   * match is rated as a whole (see OnlineMatch.rating_delta).
   */
  rating_delta: [number, number] | null;
  created_at: string;
  updated_at: string;
}

/** One row of the `profiles` table. */
export interface Profile {
  id: string;
  username: string;
  rating: number;
  games_played: number;
  wins: number;
  losses: number;
  draws: number;
  /** Equipped flair (a cosmetic item id), shown beside the name; absent on rows read before the cosmetics migration. */
  flair?: string | null;
  /** Equipped title (a cosmetic item id), shown under the name. */
  title?: string | null;
}

/** A request to the game function. Every request needs a signed-in user. */
export type GameRequest =
  /** Starts a casual game or a ranked match (default casual), seating the creator as `side` in game 1. */
  | { action: 'create'; side: Player; mode?: GameMode }
  | { action: 'join'; code: string }
  | { action: 'move'; gameId: string; seq: number; move: Move }
  /** Resigns the game; in a ranked match, `match: true` concedes the whole match. */
  | { action: 'resign'; gameId: string; match?: boolean }
  /** Withdraws a game nobody has joined; the invited player of a rematch offer may also decline it this way. */
  | { action: 'cancel'; gameId: string }
  /**
   * Offers a rematch after finished game `gameId` (a casual game, or the last
   * game of a ranked match): same mode, colours swapped. If the opponent has
   * already offered one, accepts theirs instead.
   */
  | { action: 'rematch'; gameId: string }
  /** Accepts the rematch offer `gameId` made to the caller, starting it. */
  | { action: 'accept'; gameId: string }
  /** Ends the game as a loss for the player to move if their clock has run out. */
  | { action: 'timeout'; gameId: string }
  /** Tells the server the player is using the page (see presence.ts). */
  | { action: 'active'; gameId: string }
  /** Ends the game in the caller's favour if the player to move has left (ranked: the whole match). */
  | { action: 'abandon'; gameId: string }
  /**
   * Looks for an opponent (see matchmaking.ts): joins the queue for `mode`,
   * or, when already waiting, checks in and tries pairing again. Answered
   * with the new game once paired, otherwise with the search's status.
   */
  | { action: 'seek'; mode: GameMode }
  /** Stops looking for an opponent. Answered with the game if a pairing got there first. */
  | { action: 'unseek' };

/** Machine-readable error codes the game function can return. */
export type GameErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'not_found'
  | 'forbidden'
  | 'conflict'
  | 'illegal_move'
  | 'rate_limited'
  | 'server_error';

/**
 * The game function's reply: the updated game, the status of a search for
 * an opponent (null once the player has left the queue), or an error.
 */
export type GameResponse =
  | { game: OnlineGame }
  | { seeking: SeekStatus | null }
  | { error: { code: GameErrorCode; message: string } };

/** Letters and digits used in invite codes (no 0/O or 1/I/L, which are easy to misread). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Length of an invite code. */
export const CODE_LENGTH = 6;

/** Usernames: 3 to 20 letters, digits or underscores (matches the database check). */
export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;

/** Normalises user input into an invite code ("k7q 2zp" -> "K7Q2ZP"), or null if it cannot be one. */
export function normalizeCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** True if `v` is a whole number. */
function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v);
}

/**
 * Reads a Move from untrusted JSON. Returns a fresh, plain Move (so no extra
 * fields or prototype tricks survive), or null if the shape is wrong. It does
 * not check legality; the rules engine does that.
 */
export function parseMove(raw: unknown): Move | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  if (m.kind === 'place' && isInt(m.cell)) return { kind: 'place', cell: m.cell };
  if (m.kind === 'sow' && isInt(m.from) && Array.isArray(m.dir) && m.dir.length === 2) {
    const dir = DIRECTIONS.find((d) => d[0] === (m.dir as unknown[])[0] && d[1] === (m.dir as unknown[])[1]);
    if (dir) return { kind: 'sow', from: m.from, dir };
  }
  return null;
}

/** Replays `moves` from the opening position. Throws if any move is illegal. */
export function replay(moves: readonly Move[]): GameState {
  let state = newGame();
  for (const m of moves) state = applyMove(state, m);
  return state;
}

/** Converts a rules-engine result into the stored online result. */
export function toOnlineResult(r: GameResult): OnlineResult {
  return { winner: r.winner, reason: r.reason };
}

/** The side `userId` plays in `game`, or null if they are not seated. */
export function sideOf(game: Pick<OnlineGame, 'dark' | 'light'>, userId: string | null | undefined): Player | null {
  if (!userId) return null;
  if (game.dark === userId) return 0;
  if (game.light === userId) return 1;
  return null;
}

/** True if two moves are the same half-move. */
export function sameMove(a: Move, b: Move): boolean {
  if (a.kind === 'place') return b.kind === 'place' && a.cell === b.cell;
  return b.kind === 'sow' && a.from === b.from && a.dir[0] === b.dir[0] && a.dir[1] === b.dir[1];
}

/** Ordering of statuses: a game only ever moves forward through these. */
const STATUS_RANK: Record<GameStatus, number> = { waiting: 0, active: 1, finished: 2, aborted: 2 };

/**
 * True if `next` is a later snapshot of the same game than `prev`. Live
 * updates and request replies can arrive out of order; older ones are dropped.
 * A finished game changes once more, when a rematch is offered after it.
 */
export function isNewer(next: OnlineGame, prev: OnlineGame | null): boolean {
  if (!prev || prev.id !== next.id) return true;
  if (next.move_count !== prev.move_count) return next.move_count > prev.move_count;
  if (next.status !== prev.status) return STATUS_RANK[next.status] > STATUS_RANK[prev.status];
  return !!next.rematch_game && !prev.rematch_game;
}
