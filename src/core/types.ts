/**
 * Shared types for the Sown rules engine.
 *
 * Coordinates: the board is a 10 x 10 grid. Row 0 is the TOP of the screen and
 * column 0 is the LEFT. The outer ring (row/col 0 or 9) is the entry ring; the
 * inner 8 x 8 (rows/cols 1..8) is the field. Field squares use chess-style
 * names: column 1..8 -> a..h, row r -> rank (9 - r), so row 8 col 1 is "a1".
 */

/** The two players. Dark always moves first. */
export type Player = 0 | 1;

/** Display names, indexed by Player. */
export const PLAYER_NAMES: readonly [string, string] = ['Dark', 'Light'];

/** A cell index 0..99 (row * 10 + col). */
export type Cell = number;

/** The 8 sowing directions as [dRow, dCol]. */
export type Direction = readonly [number, number];

/** Which step of the turn the current player is on. */
export type Phase = 'place' | 'sow' | 'over';

/** A placement: drop one bead from supply onto a ring cell. */
export interface PlaceMove {
  kind: 'place';
  cell: Cell;
}

/** A sow: lift all of the mover's beads from `from` and drop one per cell along `dir`. */
export interface SowMove {
  kind: 'sow';
  from: Cell;
  dir: Direction;
}

/** Either half of a turn. */
export type Move = PlaceMove | SowMove;

/** How a finished game was decided. */
export type WinReason = 'wells' | 'squares' | 'beads' | 'draw';

/** Result of a finished game. `winner` is null only for a draw. */
export interface GameResult {
  winner: Player | null;
  reason: WinReason;
}

/** The complete, serialisable state of a game. Treat as immutable outside the engine. */
export interface GameState {
  /** beads[cell][player] = number of that player's beads on the cell. */
  beads: [number, number][];
  /** lastSower[cell] = player who most recently sowed a bead onto the cell, or -1. */
  lastSower: (Player | -1)[];
  /** Beads each player still holds in supply. */
  supply: [number, number];
  /** Whose turn it is. */
  toMove: Player;
  /** Which half of the turn is next. */
  phase: Phase;
  /** Number of completed full turns (one turn = one player's place + sow). */
  turnsPlayed: number;
  /** Total turns before the fallback count is scored. */
  turnLimit: number;
  /** Sow-only rounds at the end of the game (the last 2 x extraRounds of turnLimit). */
  extraRounds: number;
  /** Wells a player must own at the end of their turn to win. */
  wellsToWin: number;
  /** Set once the game is over. */
  result: GameResult | null;
}

/** Tunable rule constants, so variants can be tried without touching logic. */
export interface RuleConfig {
  /** Beads each player starts with (rulebook: 28). */
  beadsPerPlayer: number;
  /** Wells needed to win at the end of your turn (rulebook: 5). */
  wellsToWin: number;
  /** Sow-only rounds played after all beads are placed (rulebook: 10). */
  extraRounds: number;
}

/** The official rules from the Sown rulebook. */
export const DEFAULT_RULES: RuleConfig = {
  beadsPerPlayer: 28,
  wellsToWin: 5,
  extraRounds: 10,
};
