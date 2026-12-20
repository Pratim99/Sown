/**
 * The rules of online play, independent of any database or web framework:
 * creating a casual game or a ranked match, joining it by invite code,
 * playing a half-move, resigning and cancelling. Every move is replayed
 * through the shared rules engine before it is stored, so a modified browser
 * cannot cheat, and every move is checked against the mover's clock.
 *
 * Storage is reached only through the GameStore interface, which keeps this
 * file unit-testable with an in-memory store (tests/online/service.test.ts)
 * and lets the database layer change without touching the rules.
 */
import { applyMove, isLegal, opponent, type Move, type Player } from '../../src/core';
import {
  CODE_ALPHABET, CODE_LENGTH, normalizeCode, replay, sideOf, toOnlineResult,
  type GameErrorCode, type OnlineGame, type OnlineResult,
} from '../../src/online/protocol';
import { roleOnSide, type GameMode, type MatchRole, type OnlineMatch } from '../../src/online/match';
import { TIME_CONTROLS, turnTimedOut } from '../../src/online/turnClock';
import { planMatchUpdate, type MatchUpdate } from './match';

/** The fields needed to insert a new waiting game. */
export interface NewGame {
  code: string;
  created_by: string;
  dark: string | null;
  light: string | null;
  mode: GameMode;
  /** Both players' starting clocks, [dark, light] in milliseconds. */
  clock_ms: [number, number];
  increment_ms: number;
}

/** A rematch offer to insert: a waiting game that only `invited` may join. */
export interface RematchOffer {
  created_by: string;
  invited: string;
  dark: string | null;
  light: string | null;
  mode: GameMode;
  clock_ms: [number, number];
  increment_ms: number;
}

/** Persistence used by the service. Every method is a single atomic operation. */
export interface GameStore {
  /** Inserts a waiting game; returns 'code_taken' if the invite code already exists. */
  insertGame(game: NewGame): Promise<OnlineGame | 'code_taken'>;
  /** Loads a game by id, or null. */
  getGame(id: string): Promise<OnlineGame | null>;
  /** Loads a game by invite code, or null. */
  getGameByCode(code: string): Promise<OnlineGame | null>;
  /**
   * Seats `userId` in the empty `seat` and starts the game (and Dark's
   * clock), only if it is still waiting with that seat open. Starting a
   * ranked game also creates its match, with the game's creator as player A.
   */
  seatPlayer(id: string, seat: 'dark' | 'light', userId: string): Promise<OnlineGame | null>;
  /**
   * Appends `move` (or nothing, for a resignation or timeout) to an active
   * game whose move_count is still `expected`. A sow completes a turn: the
   * time the mover used comes off their clock, the increment is added, and
   * the next player's clock starts. `result` ends the game; a ranked game
   * then needs `match`, which updates its match, creates the next game or
   * rates the finished match. Returns null if the game changed meanwhile.
   */
  commit(
    id: string, expected: number, move: Move | null, toMove: Player, result: OnlineResult | null, match?: MatchUpdate | null,
  ): Promise<OnlineGame | null>;
  /** Loads a match by id, or null. */
  getMatch(id: string): Promise<OnlineMatch | null>;
  /** Marks a waiting game as aborted. Returns null if it is no longer waiting. */
  abort(id: string): Promise<OnlineGame | null>;
  /**
   * Creates rematch offer `offer` (waiting, no invite code) after finished
   * game `oldId` and links the old game to it, unless the old game already
   * has a rematch: then nothing is created and that existing game is returned.
   */
  offerRematch(oldId: string, offer: RematchOffer): Promise<OnlineGame>;
  /** Records that `userId` is using the page of game `gameId` now (by the store's clock). */
  touchActivity(gameId: string, userId: string): Promise<void>;
  /** When `userId` was last reported active in game `gameId` (ISO time), or null if never. */
  getActivity(gameId: string, userId: string): Promise<string | null>;
}

/** An expected failure, reported to the browser with an HTTP status and error code. */
export class ServiceError extends Error {
  /** Creates an error with a machine-readable `code` and a human-readable message. */
  constructor(readonly code: GameErrorCode, message: string) {
    super(message);
    this.name = 'ServiceError';
  }
}

/** The current time in milliseconds; injectable so tests can move the clock. */
export type Clock = () => number;

/** Source of random numbers in [0, 1); injectable so tests are repeatable. */
export type RandomSource = () => number;

/** Cryptographically strong default RandomSource. */
export const secureRandom: RandomSource = () => {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 2 ** 32;
};

/** Makes a random invite code from CODE_ALPHABET. */
export function makeCode(random: RandomSource = secureRandom): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  return code;
}

/** How many times to retry when a fresh invite code collides or a write races. */
const MAX_ATTEMPTS = 5;

/** Loads a game or throws not_found. */
export async function mustGet(store: GameStore, id: string): Promise<OnlineGame> {
  const game = await store.getGame(id);
  if (!game) throw new ServiceError('not_found', 'That game does not exist.');
  return game;
}

/**
 * Creates a waiting game with `userId` seated as `side`, under a fresh invite
 * code: a single casual game, or the first game of a ranked match. Its clocks
 * come from the mode's time control.
 */
export async function createGame(
  store: GameStore, userId: string, side: Player, random: RandomSource = secureRandom, mode: GameMode = 'casual',
): Promise<OnlineGame> {
  const { baseMs, incrementMs } = TIME_CONTROLS[mode];
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const inserted = await store.insertGame({
      code: makeCode(random),
      created_by: userId,
      dark: side === 0 ? userId : null,
      light: side === 1 ? userId : null,
      mode,
      clock_ms: [baseMs, baseMs],
      increment_ms: incrementMs,
    });
    if (inserted !== 'code_taken') return inserted;
  }
  throw new ServiceError('server_error', 'Could not create a unique invite code; please try again.');
}

/**
 * Joins the game with invite code `rawCode` in its open seat. Joining a game
 * you are already seated in simply returns it, so a reloaded page can rejoin.
 */
export async function joinGame(store: GameStore, userId: string, rawCode: string): Promise<OnlineGame> {
  const code = normalizeCode(rawCode);
  if (!code) throw new ServiceError('bad_request', 'Invite codes are 6 letters and digits.');
  const game = await store.getGameByCode(code);
  if (!game) throw new ServiceError('not_found', 'No game has that invite code.');
  if (sideOf(game, userId) !== null) return game;
  if (game.status !== 'waiting') throw new ServiceError('conflict', 'That game already has two players.');
  if (game.invited !== null && game.invited !== userId) throw new ServiceError('forbidden', 'That game is a rematch for someone else.');
  const seat = game.dark === null ? 'dark' : 'light';
  const joined = await store.seatPlayer(game.id, seat, userId);
  if (!joined) throw new ServiceError('conflict', 'Someone else joined that game first.');
  return joined;
}

/**
 * Plays one half-move for `userId`. `seq` is the number of half-moves the
 * player's browser had seen; a mismatch means it is out of date (conflict).
 * A move that arrives after the player's clock ran out is refused and ends
 * the game as a loss on time instead.
 */
export async function playMove(
  store: GameStore, userId: string, gameId: string, seq: number, move: Move, now: Clock = Date.now,
): Promise<OnlineGame> {
  const game = await mustGet(store, gameId);
  const side = sideOf(game, userId);
  if (side === null) throw new ServiceError('forbidden', 'You are not playing in this game.');
  if (game.status !== 'active') throw new ServiceError('conflict', `The game is ${game.status}.`);
  if (seq !== game.move_count) throw new ServiceError('conflict', 'Your board is out of date; it will refresh.');
  const state = replay(game.moves);
  if (state.toMove !== side) throw new ServiceError('forbidden', 'It is not your turn.');
  if (turnTimedOut(game, now())) {
    await endGame(store, game, null, game.to_move, { winner: opponent(side), reason: 'timeout' });
    throw new ServiceError('conflict', 'Your clock ran out, so the game is over.');
  }
  if (!isLegal(state, move)) throw new ServiceError('illegal_move', 'That move is not legal.');
  const next = applyMove(state, move);
  const saved = next.result
    ? await endGame(store, game, move, next.toMove, toOnlineResult(next.result))
    : await store.commit(game.id, seq, move, next.toMove, null);
  if (!saved) throw new ServiceError('conflict', 'The game changed; it will refresh.');
  return saved;
}

/**
 * Resigns an active game for `userId`; the opponent wins it. In a ranked
 * match, `wholeMatch` concedes the match too, so nobody has to sit out the
 * remaining games. Retries if a move lands at the same moment.
 */
export async function resign(store: GameStore, userId: string, gameId: string, wholeMatch = false): Promise<OnlineGame> {
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const game = await mustGet(store, gameId);
    const side = sideOf(game, userId);
    if (side === null) throw new ServiceError('forbidden', 'You are not playing in this game.');
    if (game.status !== 'active') throw new ServiceError('conflict', `The game is ${game.status}.`);
    const saved = await endGame(store, game, null, game.to_move, { winner: opponent(side), reason: 'resign' }, wholeMatch ? side : null);
    if (saved) return saved;
  }
  throw new ServiceError('conflict', 'Could not resign; please try again.');
}

/**
 * Ends active `game` with `result`, after `move` (or none, for a
 * resignation or timeout). A casual game simply ends, unrated. A ranked game
 * also moves its match on: the score, then the next game or, once the match
 * is decided, its rating change. `concededBy` is the colour of a player who
 * resigned the whole match. Returns null if the game changed meanwhile.
 */
export async function endGame(
  store: GameStore, game: OnlineGame, move: Move | null, toMove: Player, result: OnlineResult, concededBy: Player | null = null,
): Promise<OnlineGame | null> {
  if (game.mode !== 'ranked') return store.commit(game.id, game.move_count, move, toMove, result);
  const match = game.match_id ? await store.getMatch(game.match_id) : null;
  if (!match || game.match_game === null) throw new Error(`ranked game ${game.id} has no match`);
  const conceder: MatchRole | null = concededBy === null ? null : roleOnSide(match.a_first_side, game.match_game, concededBy);
  return store.commit(game.id, game.move_count, move, toMove, result, planMatchUpdate(match, game, result, conceder));
}

/**
 * Cancels a game nobody has joined yet. Only its creator may do this, and
 * the invited player of a rematch offer, which is how they decline it.
 */
export async function cancelGame(store: GameStore, userId: string, gameId: string): Promise<OnlineGame> {
  const game = await mustGet(store, gameId);
  if (game.created_by !== userId && game.invited !== userId) {
    throw new ServiceError('forbidden', 'Only the player who created a game can cancel it.');
  }
  if (game.status !== 'waiting') throw new ServiceError('conflict', 'Only a game that has not started can be cancelled.');
  const aborted = await store.abort(game.id);
  if (!aborted) throw new ServiceError('conflict', 'Someone joined just now; the game has started.');
  return aborted;
}
