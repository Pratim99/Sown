/**
 * Builds what the board draws over the position: the cells the mover may
 * click, the chosen sow origin with its eight direction arrows, the ghost of
 * a previewed sow, and the faint marks of the previous turn. A pure function
 * of the game and the selection, so it is unit tested (tests/game.test.ts).
 */
import { DIRECTIONS, RING_CELLS, legalSows, sowPath, type Cell, type GameState } from '../../core';
import type { TurnRecord } from '../../game/history';
import { EMPTY_OVERLAY, type ArrowSpec, type OverlaySpec } from './types';

/** Everything the overlay depends on. */
export interface OverlayInput {
  state: GameState;
  /** The last completed turn, for the previous-move marks. */
  lastRecord: TurnRecord | undefined;
  /** Ring cell placed earlier in the current turn, or null. */
  placedThisTurn: Cell | null;
  /** True if a human may act on the board now; otherwise only the marks are drawn. */
  interactive: boolean;
  /** The chosen sow origin, or null. */
  selected: Cell | null;
  /** The previewed direction (index into DIRECTIONS), or null. */
  preview: number | null;
}

/** The cells the mover can sow from. */
export function sowOrigins(state: GameState): Cell[] {
  return [...new Set(legalSows(state).map((m) => m.from))];
}

/** Builds the overlay for `input` (see the file comment). */
export function buildOverlay({ state, lastRecord, placedThisTurn, interactive, selected, preview }: OverlayInput): OverlaySpec {
  const base: OverlaySpec = {
    ...EMPTY_OVERLAY,
    lastPlace: placedThisTurn === null ? lastRecord?.place ?? null : null,
    lastSow: lastRecord ? { from: lastRecord.from, path: lastRecord.path } : null,
  };
  if (!interactive) return base;
  if (state.phase === 'place') return { ...base, targets: RING_CELLS };

  const origins = sowOrigins(state);
  if (selected === null) return { ...base, targets: origins };
  const legal = legalSows(state).filter((m) => m.from === selected);
  const arrows: ArrowSpec[] = DIRECTIONS.map((d, dir) => ({
    dir,
    enabled: legal.some((m) => m.dir[0] === d[0] && m.dir[1] === d[1]),
  }));
  let ghost: OverlaySpec['ghost'] = null;
  if (preview !== null && arrows[preview].enabled) {
    const path = sowPath(selected, DIRECTIONS[preview], state.beads[selected][state.toMove]) ?? [];
    ghost = { path, player: state.toMove, dir: preview };
  }
  return { ...base, targets: origins.filter((c) => c !== selected), selected, arrows, ghost };
}
