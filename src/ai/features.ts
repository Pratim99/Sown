/**
 * Learned evaluation for Sown: a feature vector of a position plus a linear
 * model whose weights were trained by self-play (see training/README.md).
 *
 * The model predicts the probability that Dark wins:
 *
 *   P(Dark wins) = sigmoid(w . phi(position))
 *
 * phi is computed from Dark's point of view: every board feature is
 * "Dark's amount minus Light's amount", and the side-to-move features are
 * signed +1 when Dark is to move and -1 when Light is. Swapping colours
 * therefore negates phi, so one weight vector serves both players.
 *
 * Game-phase taper: each raw feature appears twice, once scaled by
 * (1 - progress) and once by progress, where progress = turnsPlayed /
 * turnLimit. The model can thus value, say, square count very differently
 * in the opening (where wells decide) and near the turn limit (where the
 * square count decides the game).
 *
 * The training run lives in training/; this module is shared by the trainer
 * and the in-browser search so both compute exactly the same features.
 */
import { CENTER_W, DRAW, FIELD, NO_RESULT, WELL, type FastBoard } from './fastboard';
import { bestWellGain, terminalScore } from './evaluate';
import { OUTER_WELLS } from '../core';
import { LEARNED_WEIGHTS } from './learnedWeights';

/** Names of the raw (untapered) features, in vector order. */
export const RAW_FEATURES = [
  'tempo', // +1 if Dark is to move, -1 if Light
  'squares', // field squares owned
  'outerWells', // outer wells owned
  'innerWells', // inner (pinwheel) wells owned
  'nearWin', // owns wellsToWin - 1 or more wells (0/1)
  'safeSquares', // non-well squares held by a margin of 2+
  'safeWells', // wells held by a margin of 2+
  'thinWells', // wells held by a margin of exactly 1
  'tiedWells', // wells held only through the tie rule (last sower)
  'centre', // centre weight of owned squares
  'pressure', // neighbouring beads around empty / tied ordinary squares
  'wellPressure', // neighbouring beads around unowned wells
  'supply', // beads still in supply
  'ringBeads', // beads sitting on the entry ring
  'ownBeads', // beads on squares one owns (the fallback tiebreak)
  'moverGain', // wells the side to move can gain with one sow (signed by mover)
  'moverWins', // the side to move can reach wellsToWin with one sow (signed by mover)
  'waiterGain', // same gain for the side NOT to move (signed by that side)
] as const;

/** Number of raw features. */
export const RAW_COUNT = RAW_FEATURES.length;
/** Length of the full (tapered) feature vector: early half, then late half. */
export const FEATURE_COUNT = RAW_COUNT * 2;

/**
 * Fixed per-feature scale divisors that bring every raw feature to roughly
 * unit size, so one learning rate suits all weights.
 */
const SCALE = new Float64Array([
  1, 8, 1, 1, 1, 8, 1, 1, 1, 20, 40, 20, 10, 10, 20, 1, 1, 1,
]);

/** Logit units are multiplied by this to put learned scores on the search's integer-ish scale. */
export const LOGIT_SCALE = 10_000;

/** 1 for the four outer wells (the rest of WELL are inner wells). */
const OUTER = new Uint8Array(FIELD.length);
for (const c of OUTER_WELLS) OUTER[c] = 1;

/** Field cells as a typed array for fast iteration. */
const FIELD_CELLS = Int16Array.from(
  Array.from({ length: FIELD.length }, (_, i) => i).filter((i) => FIELD[i] === 1),
);

/** Scratch buffer for raw features (avoids allocating per call). */
const raw = new Float64Array(RAW_COUNT);

/**
 * Writes the tapered feature vector of a running position into `out`
 * (length FEATURE_COUNT), from Dark's point of view. The position must not
 * be finished (callers score finished games with terminalScore).
 */
export function extractFeatures(f: FastBoard, out: Float64Array): void {
  raw.fill(0);
  const b0 = f.b0;
  const b1 = f.b1;
  const mover = f.toMove;
  const ms = mover === 0 ? 1 : -1;
  raw[0] = ms;
  raw[1] = f.sq[0] - f.sq[1];
  const near = f.wellsToWin - 1;
  raw[4] = (f.wells[0] >= near ? 1 : 0) - (f.wells[1] >= near ? 1 : 0);
  for (let i = 0; i < FIELD_CELLS.length; i++) {
    const c = FIELD_CELLS[i];
    const a = b0[c];
    const d = b1[c];
    const o = f.owner(c);
    const sgn = o === 0 ? 1 : o === 1 ? -1 : 0;
    if (WELL[c]) {
      if (sgn !== 0) {
        raw[OUTER[c] ? 2 : 3] += sgn;
        const margin = a > d ? a - d : d - a;
        if (margin >= 2) raw[6] += sgn;
        else if (margin === 1) raw[7] += sgn;
        else raw[8] += sgn;
      } else {
        raw[11] += f.nb0[c] - f.nb1[c];
      }
    } else if (sgn !== 0) {
      const margin = a > d ? a - d : d - a;
      if (margin >= 2) raw[5] += sgn;
    } else {
      raw[10] += f.nb0[c] - f.nb1[c];
    }
    if (sgn !== 0) {
      raw[9] += sgn * CENTER_W[c];
      raw[14] += sgn * (o === 0 ? a : d);
    }
  }
  raw[12] = f.supply[0] - f.supply[1];
  let ring0 = 0;
  let ring1 = 0;
  for (let c = 0; c < FIELD.length; c++) {
    if (FIELD[c]) continue;
    ring0 += b0[c];
    ring1 += b1[c];
  }
  raw[13] = ring0 - ring1;
  const gain = bestWellGain(f, mover);
  raw[15] = ms * gain;
  raw[16] = f.wells[mover] + gain >= f.wellsToWin ? ms : 0;
  raw[17] = -ms * bestWellGain(f, 1 - mover);
  const p = Math.min(1, f.turnsPlayed / f.turnLimit);
  for (let i = 0; i < RAW_COUNT; i++) {
    const v = raw[i] / SCALE[i];
    out[i] = v * (1 - p);
    out[i + RAW_COUNT] = v * p;
  }
}

/** Dot product of a weight vector with a feature vector. */
export function dot(w: ArrayLike<number>, x: Float64Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += w[i] * x[i];
  return s;
}

/** Scratch feature buffer for learnedEvaluate. */
const phi = new Float64Array(FEATURE_COUNT);

/**
 * Learned evaluation from player `me`'s point of view, on the same scale
 * as evaluate(): the model's logit (log-odds that Dark wins) times
 * LOGIT_SCALE, negated for Light. Finished games get the decisive score.
 * `w` defaults to the shipped weights; the trainer passes its own.
 */
export function learnedEvaluate(f: FastBoard, me: number, w: ArrayLike<number> = LEARNED_WEIGHTS): number {
  if (f.winner !== NO_RESULT) return terminalScore(f, me);
  extractFeatures(f, phi);
  const v = dot(w, phi) * LOGIT_SCALE;
  return me === 0 ? v : -v;
}

/** Outcome of a finished game for the trainer: 1 Dark won, 0 Light won, 0.5 draw. */
export function outcomeForDark(f: FastBoard): number {
  if (f.winner === DRAW) return 0.5;
  return f.winner === 0 ? 1 : 0;
}
