/**
 * Text formatting for the side panel and move log: move notation such as
 * "12. Dark: place ring(0,3), sow e6→NE x3", phase descriptions, turn
 * counters and end-of-game explanations. Pure functions of game state.
 */
import {
  DIRECTION_NAMES, DIRECTIONS, PLAYER_NAMES, beadsOnOwnedSquares, cellName, squaresOwned,
  type Cell, type Direction, type GameState, type Player, type SowMove,
} from '../core';

/** Returns the index of `dir` in DIRECTIONS (0..7). */
export function directionIndex(dir: Direction): number {
  return DIRECTIONS.findIndex(([r, c]) => r === dir[0] && c === dir[1]);
}

/** Formats a sow as "e6→NE x3", where 3 is the number of beads lifted. */
export function formatSow(move: SowMove, count: number): string {
  return `${cellName(move.from)}→${DIRECTION_NAMES[directionIndex(move.dir)]} x${count}`;
}

/**
 * Formats one full turn for the move log. `turnNumber` is 1-based and
 * `placed` is null when the player had no supply left.
 */
export function formatTurn(turnNumber: number, player: Player, placed: Cell | null, sow: string): string {
  const place = placed === null ? '' : `place ${cellName(placed)}, `;
  return `${turnNumber}. ${PLAYER_NAMES[player]}: ${place}sow ${sow}`;
}

/** Formats the log line for a turn skipped because the player had no legal sow. */
export function formatPass(turnNumber: number, player: Player): string {
  return `${turnNumber}. ${PLAYER_NAMES[player]}: no legal sow — passes`;
}

/**
 * Describes where the game is in its schedule: "Turn 12 of 76" while beads
 * are being placed, "Sow-only round N of 10" once both supplies are empty.
 * Reads the schedule from the state, so rule variants count correctly.
 */
export function turnCounter(s: GameState): { main: string; sub: string } {
  const turn = Math.min(s.turnsPlayed + 1, s.turnLimit);
  const main = `Turn ${turn} of ${s.turnLimit}`;
  if (s.supply[0] === 0 && s.supply[1] === 0) {
    const extra = s.extraRounds;
    // Every turn before the sow-only rounds placed one bead.
    const placingTurns = s.turnLimit - 2 * extra;
    const round = Math.min(extra, Math.max(1, Math.floor((s.turnsPlayed - placingTurns) / 2) + 1));
    return { main, sub: `Sow-only round ${round} of ${extra}` };
  }
  return { main, sub: 'Placing beads on the entry ring' };
}

/** Describes the current step for the status line, e.g. "Dark — place a bead on the ring". */
export function stepText(s: GameState): string {
  if (s.phase === 'over') return 'Game over';
  const who = PLAYER_NAMES[s.toMove];
  return s.phase === 'place'
    ? `${who} — place a bead on the blue ring`
    : `${who} — sow: pick a cell, then a direction`;
}

/** Returns the headline and explanation shown in the end-of-game banner. */
export function resultText(s: GameState): { title: string; detail: string } {
  const r = s.result;
  if (!r) return { title: '', detail: '' };
  const sq = [squaresOwned(s, 0), squaresOwned(s, 1)];
  const bd = [beadsOnOwnedSquares(s, 0), beadsOnOwnedSquares(s, 1)];
  if (r.winner === null) {
    return {
      title: 'A draw',
      detail: `Squares are level at ${sq[0]}–${sq[1]} and so are beads on owned squares (${bd[0]}–${bd[1]}).`,
    };
  }
  const w = PLAYER_NAMES[r.winner];
  const title = `${w} wins`;
  switch (r.reason) {
    case 'wells':
      return { title, detail: `${w} holds ${s.wellsToWin} of the 8 wells at the end of the turn.` };
    case 'squares':
      return { title, detail: `After the final sow-only round, ${w} owns more squares (${sq[0]}–${sq[1]}, Dark–Light).` };
    default:
      return {
        title,
        detail: `Squares tied ${sq[0]}–${sq[1]}; ${w} has more beads on its own squares (${bd[0]}–${bd[1]}, Dark–Light).`,
      };
  }
}
