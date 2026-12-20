/**
 * The Sown rules engine: creating a game, listing legal moves,
 * applying moves, ownership, and deciding the winner.
 *
 * Every function here is pure: it never mutates its input state and always
 * returns a fresh GameState. That keeps undo, AI search and testing simple.
 */
import {
  CELL_COUNT, DIRECTIONS, FIELD_CELLS, RING_CELLS, WELLS, isField, isRing, isWell, sowPath,
} from './board';
import {
  DEFAULT_RULES, type Cell, type GameResult, type GameState, type Move, type Player,
  type RuleConfig, type SowMove,
} from './types';

/** Returns the other player. */
export function opponent(p: Player): Player {
  return p === 0 ? 1 : 0;
}

/**
 * Creates the starting position: an empty board, full supplies, Dark to place.
 * The turn limit is every bead placed (2 x beads turns) plus the extra
 * sow-only rounds (2 turns per round).
 */
export function newGame(rules: RuleConfig = DEFAULT_RULES): GameState {
  return {
    beads: Array.from({ length: CELL_COUNT }, () => [0, 0] as [number, number]),
    lastSower: Array.from({ length: CELL_COUNT }, () => -1 as const),
    supply: [rules.beadsPerPlayer, rules.beadsPerPlayer],
    toMove: 0,
    phase: 'place',
    turnsPlayed: 0,
    turnLimit: 2 * rules.beadsPerPlayer + 2 * rules.extraRounds,
    extraRounds: rules.extraRounds,
    wellsToWin: rules.wellsToWin,
    result: null,
  };
}

/** Makes a deep copy of a state so it can be changed safely. */
export function cloneState(s: GameState): GameState {
  return {
    ...s,
    beads: s.beads.map(([a, b]) => [a, b] as [number, number]),
    lastSower: s.lastSower.slice(),
    supply: [s.supply[0], s.supply[1]],
    result: s.result ? { ...s.result } : null,
  };
}

/**
 * Who owns a cell right now, or null.
 * - Ring cells never belong to anybody.
 * - A field square belongs to whoever has strictly more beads on it.
 * - A tied (non-empty) WELL belongs to whoever last sowed onto it.
 * - Tied plain squares and empty squares belong to nobody.
 */
export function ownerOf(s: GameState, cell: Cell): Player | null {
  if (isRing(cell)) return null;
  const [d, l] = s.beads[cell];
  if (d > l) return 0;
  if (l > d) return 1;
  if (d > 0 && isWell(cell)) {
    const last = s.lastSower[cell];
    return last === -1 ? null : last;
  }
  return null;
}

/** Counts how many of the 8 wells a player owns. */
export function wellsOwned(s: GameState, p: Player): number {
  let n = 0;
  for (const w of WELLS) if (ownerOf(s, w) === p) n++;
  return n;
}

/** Counts how many field squares (wells included) a player owns. */
export function squaresOwned(s: GameState, p: Player): number {
  let n = 0;
  for (const c of FIELD_CELLS) if (ownerOf(s, c) === p) n++;
  return n;
}

/** Tiebreak count: the player's own beads sitting on squares that player owns. */
export function beadsOnOwnedSquares(s: GameState, p: Player): number {
  let n = 0;
  for (const c of FIELD_CELLS) if (ownerOf(s, c) === p) n += s.beads[c][p];
  return n;
}

/**
 * True if a stack of `k` beads on `cell` could be sown: some
 * direction has room for the whole line.
 */
function canSowFrom(cell: Cell, k: number): boolean {
  return k > 0 && DIRECTIONS.some((dir) => sowPath(cell, dir, k) !== null);
}

/** True if the mover has at least one legal sow, as if `extra` held one more of their beads. */
function hasSowAfterPlacing(s: GameState, extra: Cell): boolean {
  const me = s.toMove;
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    if (canSowFrom(cell, s.beads[cell][me] + (cell === extra ? 1 : 0))) return true;
  }
  return false;
}

/**
 * Lists every ring cell the mover may place on: any ring cell while they have
 * supply, except one that would leave them no legal sow afterwards (a stack
 * of 10 on a ring cell fits in no direction). Without that exception a player
 * could freeze the game in the middle of their own turn. Some ring cell
 * always stays open: a player holds at most 27 beads on the board when
 * placing, so at least 9 of the 36 ring cells hold none of theirs, and a
 * single bead there can always be sown inward.
 */
export function legalPlacements(s: GameState): Cell[] {
  if (s.phase !== 'place' || s.supply[s.toMove] === 0) return [];
  return RING_CELLS.filter((cell) => hasSowAfterPlacing(s, cell));
}

/**
 * Lists every legal sow for the mover: any cell holding at least one of their
 * beads, in any of the 8 directions where the whole line fits on the board.
 */
export function legalSows(s: GameState): SowMove[] {
  if (s.phase !== 'sow') return [];
  const me = s.toMove;
  const out: SowMove[] = [];
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    const k = s.beads[cell][me];
    if (k === 0) continue;
    for (const dir of DIRECTIONS) {
      if (sowPath(cell, dir, k)) out.push({ kind: 'sow', from: cell, dir });
    }
  }
  return out;
}

/** Lists every legal move for the current phase (placements or sows). */
export function legalMoves(s: GameState): Move[] {
  if (s.phase === 'place') return legalPlacements(s).map((cell) => ({ kind: 'place', cell }));
  if (s.phase === 'sow') return legalSows(s);
  return [];
}

/** True if `cell` is a whole number naming one of the 100 grid cells. */
function isValidCell(cell: number): boolean {
  return Number.isInteger(cell) && cell >= 0 && cell < CELL_COUNT;
}

/**
 * True if `m` is legal in state `s`: right phase, a real cell, a placement on
 * the ring that still leaves a legal sow, or a sow in one of the 8 directions
 * whose whole line fits.
 */
export function isLegal(s: GameState, m: Move): boolean {
  if (m.kind === 'place') {
    return s.phase === 'place' && s.supply[s.toMove] > 0 && isValidCell(m.cell) && isRing(m.cell)
      && hasSowAfterPlacing(s, m.cell);
  }
  if (s.phase !== 'sow' || !isValidCell(m.from)) return false;
  if (!DIRECTIONS.some((d) => d[0] === m.dir[0] && d[1] === m.dir[1])) return false;
  const k = s.beads[m.from][s.toMove];
  return k > 0 && sowPath(m.from, m.dir, k) !== null;
}

/**
 * Applies one half-move and returns the new state. Throws on an illegal move.
 * After a sow it checks the wells win, advances the turn, and scores the
 * fallback when the turn limit is reached.
 */
export function applyMove(s: GameState, m: Move): GameState {
  if (!isLegal(s, m)) throw new Error(`Illegal move: ${JSON.stringify(m)}`);
  const next = cloneState(s);
  const me = next.toMove;

  if (m.kind === 'place') {
    next.beads[m.cell][me] += 1;
    next.supply[me] -= 1;
    next.phase = 'sow';
    return next;
  }

  const k = next.beads[m.from][me];
  const path = sowPath(m.from, m.dir, k)!;
  next.beads[m.from][me] = 0;
  for (const cell of path) {
    next.beads[cell][me] += 1;
    next.lastSower[cell] = me;
  }
  return endTurn(next);
}

/**
 * Finishes the mover's turn: checks for a wells win (only the player who just
 * moved can win this way), hands the turn over, and scores the fallback if
 * the turn limit has been reached. Also skips a turn's sow if a player has
 * no legal sow (a rare edge case the rulebook does not cover).
 * Mutates and returns `s`; callers pass a fresh clone.
 */
function endTurn(s: GameState): GameState {
  const me = s.toMove;
  s.turnsPlayed += 1;
  if (wellsOwned(s, me) >= s.wellsToWin) {
    s.result = { winner: me, reason: 'wells' };
    s.phase = 'over';
    return s;
  }
  if (s.turnsPlayed >= s.turnLimit) {
    s.result = scoreFallback(s);
    s.phase = 'over';
    return s;
  }
  s.toMove = opponent(me);
  s.phase = s.supply[s.toMove] > 0 ? 'place' : 'sow';
  if (s.phase === 'sow' && legalSows(s).length === 0) return endTurn(s);
  return s;
}

/**
 * Scores a game that reached the turn limit without a wells win:
 * most field squares, then most beads on your own squares, else a draw.
 */
export function scoreFallback(s: GameState): GameResult {
  const sq: [number, number] = [squaresOwned(s, 0), squaresOwned(s, 1)];
  if (sq[0] !== sq[1]) return { winner: sq[0] > sq[1] ? 0 : 1, reason: 'squares' };
  const bd: [number, number] = [beadsOnOwnedSquares(s, 0), beadsOnOwnedSquares(s, 1)];
  if (bd[0] !== bd[1]) return { winner: bd[0] > bd[1] ? 0 : 1, reason: 'beads' };
  return { winner: null, reason: 'draw' };
}

/** True once the game has a result. */
export function isOver(s: GameState): boolean {
  return s.result !== null;
}

/** Re-exported so callers can check field membership without importing board.ts. */
export { isField };
