/**
 * Board geometry for Sown: which cells are ring vs field, where the
 * wells are, the 8 directions, and helpers for naming cells.
 * Pure functions and constants only; no game state lives here.
 */
import type { Cell, Direction } from './types';

/** Width and height of the full grid (field + ring). */
export const SIZE = 10;

/** Number of cells in the grid. */
export const CELL_COUNT = SIZE * SIZE;

/** The 8 sowing directions: N, NE, E, SE, S, SW, W, NW (row grows downward). */
export const DIRECTIONS: readonly Direction[] = [
  [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1],
];

/** Short labels for DIRECTIONS, same order. */
export const DIRECTION_NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

/** Builds a cell index from a row and column. */
export function cellAt(row: number, col: number): Cell {
  return row * SIZE + col;
}

/** Returns the row of a cell. */
export function rowOf(cell: Cell): number {
  return Math.floor(cell / SIZE);
}

/** Returns the column of a cell. */
export function colOf(cell: Cell): number {
  return cell % SIZE;
}

/** True if (row, col) is inside the 10 x 10 grid. */
export function inBounds(row: number, col: number): boolean {
  return row >= 0 && row < SIZE && col >= 0 && col < SIZE;
}

/** True if the cell is on the outer entry ring (never scores, beads enter here). */
export function isRing(cell: Cell): boolean {
  const r = rowOf(cell);
  const c = colOf(cell);
  return r === 0 || r === SIZE - 1 || c === 0 || c === SIZE - 1;
}

/** True if the cell is one of the 64 scoring field squares. */
export function isField(cell: Cell): boolean {
  return !isRing(cell);
}

/** All 36 ring cells, clockwise from the top-left corner. */
export const RING_CELLS: readonly Cell[] = (() => {
  const out: Cell[] = [];
  for (let c = 0; c < SIZE; c++) out.push(cellAt(0, c));
  for (let r = 1; r < SIZE; r++) out.push(cellAt(r, SIZE - 1));
  for (let c = SIZE - 2; c >= 0; c--) out.push(cellAt(SIZE - 1, c));
  for (let r = SIZE - 2; r >= 1; r--) out.push(cellAt(r, 0));
  return out;
})();

/** All 64 field cells, row by row. */
export const FIELD_CELLS: readonly Cell[] = Array.from({ length: CELL_COUNT }, (_, i) => i).filter(isField);

/**
 * Converts a field cell to its chess-style name ("a1".."h8").
 * Ring cells get a bracketed grid label such as "ring(0,3)".
 */
export function cellName(cell: Cell): string {
  if (isRing(cell)) return `ring(${rowOf(cell)},${colOf(cell)})`;
  return String.fromCharCode(96 + colOf(cell)) + String(SIZE - 1 - rowOf(cell));
}

/** Parses a chess-style field name ("e6") back into a cell index. */
export function parseCell(name: string): Cell {
  const col = name.charCodeAt(0) - 96;
  const rank = Number(name.slice(1));
  if (col < 1 || col > 8 || !(rank >= 1 && rank <= 8)) throw new Error(`Bad cell name: ${name}`);
  return cellAt(SIZE - 1 - rank, col);
}

/** The four outer wells near the corners: b7, g7, b2, g2. */
export const OUTER_WELLS: readonly Cell[] = ['b7', 'g7', 'b2', 'g2'].map(parseCell);

/** The four inner wells in a pinwheel around the centre: e6, c5, f4, d3. */
export const INNER_WELLS: readonly Cell[] = ['e6', 'c5', 'f4', 'd3'].map(parseCell);

/**
 * All 8 wells. No row, column or diagonal (no line a sow can follow) passes
 * through more than two of them. (Lines at other angles can: b7, c5 and d3
 * lie on one line, but no sow travels along it.)
 */
export const WELLS: readonly Cell[] = [...OUTER_WELLS, ...INNER_WELLS];

const wellSet = new Set<Cell>(WELLS);

/** True if the cell is a well. */
export function isWell(cell: Cell): boolean {
  return wellSet.has(cell);
}

/**
 * Returns the cells a sow of `count` beads from `from` in direction `dir`
 * would land on, in order, or null if the line runs off the board.
 */
export function sowPath(from: Cell, dir: Direction, count: number): Cell[] | null {
  const path: Cell[] = [];
  let r = rowOf(from);
  let c = colOf(from);
  for (let i = 0; i < count; i++) {
    r += dir[0];
    c += dir[1];
    if (!inBounds(r, c)) return null;
    path.push(cellAt(r, c));
  }
  return path;
}
