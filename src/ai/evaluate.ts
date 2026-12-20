/**
 * Static evaluation of a Sown position for the AI.
 *
 * Adapted from the heuristics of the reference C engine used in simulation
 * testing (engine.c, SCOREMODE 3 with single-cell well zones):
 *   - square difference x 1000 (the fallback score),
 *   - well difference x (400 + 2500) (a "zone held" in engine.c),
 *   - safety bonus for an owned square whose margin is >= 2,
 *   - centre weight for owned squares,
 *   - pressure from neighbouring beads on contested / empty squares.
 * On top of that a holder of 4 wells gets a threat bonus, wells get extra
 * pressure/safety weight (they are what wins games), and finished games get
 * a decisive score that prefers quicker wins and slower losses.
 *
 * Side-to-move threat term (optional, used by medium/hard): a tied well
 * belongs to its last sower and a sow adds one bead per cell, so wells with
 * a margin of 0 or 1 change hands constantly. The evaluation therefore
 * computes how many wells the player TO MOVE can gain with one sow (also
 * counting a ring stack grown by a placement). If that gain reaches the
 * winning count the position is scored as nearly won for the side to move;
 * otherwise the gain is worth `tempoGain` per well. This acts as a cheap
 * one-ply quiescence and makes the static score much less sensitive to
 * which side moved last.
 */
import {
  CENTER_W, DIR_STEP, DRAW, FIELD, MAX_STEPS, NO_RESULT, WELL, type FastBoard,
} from './fastboard';

/** Score of a won game (minus the turn number, so faster wins score higher). */
export const WIN_SCORE = 10_000_000;
/** Any score at or above this magnitude is a decided game. */
export const WIN_THRESHOLD = WIN_SCORE - 1_000;

/** Evaluation weights; exported so tests and tuning can reference them. */
export const WEIGHTS = {
  square: 1000,
  well: 2900,
  wellThreat: 2500,
  safety: 120,
  wellSafety: 400,
  center: 20,
  pressure: 25,
  wellPressure: 75,
  tempoGain: 1800,
  tempoWin: 60_000,
} as const;

/** List of field cells as a typed array for fast iteration. */
const FIELD_LIST = Int16Array.from(
  Array.from({ length: FIELD.length }, (_, i) => i).filter((i) => FIELD[i] === 1),
);

/**
 * Evaluates a running game from player `me`'s point of view (higher is
 * better for `me`). Returns the decisive score if the game is over.
 */
export function evaluate(f: FastBoard, me: number, threats = true): number {
  if (f.winner !== NO_RESULT) return terminalScore(f, me);
  const W = WEIGHTS;
  let v = (f.sq[0] - f.sq[1]) * W.square + (f.wells[0] - f.wells[1]) * W.well;
  if (f.wells[0] >= f.wellsToWin - 1) v += W.wellThreat;
  if (f.wells[1] >= f.wellsToWin - 1) v -= W.wellThreat;
  const b0 = f.b0;
  const b1 = f.b1;
  for (let i = 0; i < FIELD_LIST.length; i++) {
    const c = FIELD_LIST[i];
    const a = b0[c];
    const d = b1[c];
    const well = WELL[c];
    if (a !== d) {
      const margin = a > d ? a - d : d - a;
      let bonus = CENTER_W[c] * W.center;
      if (margin >= 2) bonus += well ? W.wellSafety : W.safety;
      v += a > d ? bonus : -bonus;
    } else if (well && a > 0 && f.last[c] >= 0) {
      // A tied well belongs to its last sower but is fragile: centre bonus only.
      const bonus = CENTER_W[c] * W.center;
      v += f.last[c] === 0 ? bonus : -bonus;
    } else {
      v += (f.nb0[c] - f.nb1[c]) * (well ? W.wellPressure : W.pressure);
    }
  }
  if (threats) {
    const t = f.toMove;
    const gain = bestWellGain(f, t);
    let tv = f.wells[t] + gain >= f.wellsToWin ? W.tempoWin : gain * W.tempoGain;
    if (t === 1) tv = -tv;
    v += tv;
  }
  return me === 0 ? v : -v;
}

/**
 * Net number of wells player `t` can gain with a single sow: wells on the
 * sow line that would become t's, minus one if the lifted stack sat on a
 * well t owned (exact for the wells count after that sow). Ring stacks are also tried one bead
 * taller when `t` still has supply, since a placement can precede the sow.
 */
export function bestWellGain(f: FastBoard, t: number): number {
  const mine = t === 0 ? f.b0 : f.b1;
  const theirs = t === 0 ? f.b1 : f.b0;
  const canPlace = f.supply[t] > 0;
  let best = 0;
  for (let c = 0; c < mine.length; c++) {
    const k0 = mine[c];
    if (k0 === 0) continue;
    // Lifting every bead off a well I own always gives it up.
    const loss = WELL[c] && f.owner(c) === t ? 1 : 0;
    const tries = canPlace && !FIELD[c] ? 2 : 1;
    for (let extra = 0; extra < tries; extra++) {
      const k = k0 + extra;
      const base = c * 8;
      for (let d = 0; d < 8; d++) {
        if (MAX_STEPS[base + d] < k) continue;
        const step = DIR_STEP[d];
        let g = -loss;
        let x = c;
        for (let i = 0; i < k; i++) {
          x += step;
          if (WELL[x] && f.owner(x) !== t && mine[x] + 1 >= theirs[x]) g++;
        }
        if (g > best) best = g;
      }
    }
  }
  return best;
}

/** Decisive score of a finished game from `me`'s point of view. */
export function terminalScore(f: FastBoard, me: number): number {
  if (f.winner === DRAW) return 0;
  return f.winner === me ? WIN_SCORE - f.turnsPlayed : -WIN_SCORE + f.turnsPlayed;
}
