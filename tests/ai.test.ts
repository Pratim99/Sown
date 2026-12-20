/**
 * Tests for the computer opponent: the requestAiMove contract (one legal
 * half-move per phase, the cached sow of a planned turn), tactical sanity
 * (take an immediate win, block an opponent's immediate win), the static
 * evaluation's threat detection, and that the caller's state is untouched.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  RING_CELLS, applyMove, cloneState, isLegal, legalSows, newGame, wellsOwned,
  type GameState, type Player,
} from '../src/core';
import { requestAiMove, resetAiCache, setAiSeed, type AiLevel } from '../src/ai/client';
import { chooseMove, planTurn } from '../src/ai/search';
import { FastBoard } from '../src/ai/fastboard';
import { bestWellGain } from '../src/ai/evaluate';
import { makeState, randomMove } from './helpers';
import { makeRng } from '../src/ai/rng';

const LEVELS: AiLevel[] = ['easy', 'medium', 'hard'];
/** Short time budget for hard in unit tests (the browser default is 1.5 s). */
const FAST = { timeMs: 300 };

/** True if `p` (to move in `s`) has some full turn that wins on wells at once. */
function canWinNow(s: GameState, p: Player): boolean {
  if (s.result || s.toMove !== p) return false;
  const starts = s.phase === 'place' ? RING_CELLS.map((cell) => applyMove(s, { kind: 'place', cell })) : [s];
  for (const t of starts) {
    for (const m of legalSows(t)) {
      const u = applyMove(t, m);
      if (u.result?.winner === p && u.result.reason === 'wells') return true;
    }
  }
  return false;
}

/** Applies a planned turn (both halves) with the core engine. */
function playPlan(s: GameState, level: AiLevel, seed = 1): GameState {
  const plan = planTurn(s, level, { seed, ...FAST });
  let t = s;
  if (plan.place) t = applyMove(t, plan.place);
  return applyMove(t, plan.sow);
}

/** Dark holds four outer wells; one Dark bead on e5 can sow north onto e6 and win. */
function darkCanWin(): GameState {
  return makeState([
    ['b7', 2, 0], ['g7', 2, 0], ['b2', 2, 0], ['g2', 2, 0], ['e5', 1, 0],
    ['c4', 0, 2], ['d4', 0, 1],
  ]);
}

/**
 * Light holds four outer wells by a single bead and threatens e5 -> e6 for a
 * fifth. Dark (to move) can stop it, e.g. by sowing b6 north to tie b7.
 */
function lightThreatens(): GameState {
  return makeState([
    ['b7', 0, 1], ['g7', 0, 1], ['b2', 0, 1], ['g2', 0, 1], ['e5', 0, 1],
    ['b6', 1, 0], ['g3', 2, 0], ['a1', 1, 0],
  ]);
}

afterEach(() => {
  setAiSeed(null);
  resetAiCache();
});

describe('requestAiMove contract', () => {
  it('returns a legal placement in the place phase and a legal sow in the sow phase', async () => {
    setAiSeed(42);
    for (const level of ['easy', 'medium'] as AiLevel[]) {
      let s = newGame();
      const place = await requestAiMove(s, level);
      expect(place.kind).toBe('place');
      expect(isLegal(s, place)).toBe(true);
      s = applyMove(s, place);
      const sowMove = await requestAiMove(s, level);
      expect(sowMove.kind).toBe('sow');
      expect(isLegal(s, sowMove)).toBe(true);
    }
  });

  it('works for hard in a midgame position', async () => {
    setAiSeed(3);
    const rng = makeRng(9);
    let s = newGame();
    for (let i = 0; i < 30; i++) s = randomMove(s, rng);
    expect(s.result).toBeNull();
    const m = await requestAiMove(s, 'hard');
    expect(isLegal(s, m)).toBe(true);
  });

  it('reuses the planned sow after its own placement (consistent whole turn)', async () => {
    setAiSeed(5);
    const s = newGame();
    const plan = planTurn(s, 'medium', { seed: 5 });
    const place = await requestAiMove(s, 'medium');
    expect(place).toEqual(plan.place);
    const sowMove = await requestAiMove(applyMove(s, place), 'medium');
    expect(sowMove).toEqual(plan.sow);
  });

  it('searches the sow phase on its own when the placement was not its own plan', async () => {
    const s = applyMove(newGame(), { kind: 'place', cell: RING_CELLS[7] });
    const m = await requestAiMove(s, 'medium');
    expect(m.kind).toBe('sow');
    expect(isLegal(s, m)).toBe(true);
  });

  it('rejects when the game is over', async () => {
    const s = applyMove(makeState([['b7', 2, 0], ['g7', 2, 0], ['b2', 2, 0], ['g2', 2, 0], ['e5', 1, 0]], { phase: 'sow' }),
      { kind: 'sow', from: 45, dir: [-1, 0] });
    expect(s.result).not.toBeNull();
    await expect(requestAiMove(s, 'easy')).rejects.toThrow();
  });

  it('never mutates the caller\'s state', async () => {
    const s = darkCanWin();
    const before = cloneState(s);
    await requestAiMove(s, 'medium');
    planTurn(s, 'hard', FAST);
    expect(s).toEqual(before);
  });
});

describe('tactics', () => {
  it.each(LEVELS)('%s takes an immediate win', (level) => {
    const s = darkCanWin();
    expect(canWinNow(s, 0)).toBe(true);
    const t = playPlan(s, level);
    expect(t.result).toEqual({ winner: 0, reason: 'wells' });
  });

  it.each(LEVELS)('%s takes an immediate win in the sow phase', (level) => {
    const s = applyMove(darkCanWin(), { kind: 'place', cell: 0 });
    const m = chooseMove(s, level, { seed: 1, ...FAST });
    expect(applyMove(s, m).result?.winner).toBe(0);
  });

  it.each(['medium', 'hard'] as AiLevel[])('%s blocks the opponent\'s immediate 5-well win', (level) => {
    const s = lightThreatens();
    // Without a block Light wins (e.g. after a quiet Dark turn).
    const quiet = applyMove(applyMove(s, { kind: 'place', cell: 0 }), { kind: 'sow', from: 0, dir: [0, 1] });
    expect(canWinNow(quiet, 1)).toBe(true);
    for (const seed of [1, 2, 3]) {
      const t = playPlan(s, level, seed);
      expect(t.result).toBeNull();
      expect(canWinNow(t, 1)).toBe(false);
    }
  });

  it('evaluation sees how many wells the side to move can grab in one sow', () => {
    const s = lightThreatens();
    const f = FastBoard.fromState({ ...s, toMove: 1 });
    expect(bestWellGain(f, 1)).toBe(1);
    expect(wellsOwned(s, 1)).toBe(4);
  });
});

describe('legality across the whole game', () => {
  /**
   * Seeded positions from every stage of a game: the opening, the middle,
   * and the sow-only rounds after both supplies are empty.
   */
  function positionsAcrossGame(seed: number): GameState[] {
    const rng = makeRng(seed);
    const out: GameState[] = [];
    let s = newGame();
    while (!s.result) {
      // Sample at the start of a turn (a place phase, or a sow-only turn).
      if ((s.phase === 'place' || s.supply[s.toMove] === 0) && s.turnsPlayed % 9 === 0) out.push(s);
      s = randomMove(s, rng);
    }
    return out;
  }

  it.each(LEVELS)('%s plans a legal whole turn at every stage, and no placement once the supply is empty', (level) => {
    const positions = [...positionsAcrossGame(31), ...positionsAcrossGame(32)];
    expect(positions.some((s) => s.supply[s.toMove] === 0)).toBe(true);
    for (const s of positions) {
      const plan = planTurn(s, level, { seed: 1, ...FAST });
      let t = s;
      if (s.phase === 'place') {
        expect(plan.place).not.toBeNull();
        expect(isLegal(t, plan.place!)).toBe(true);
        t = applyMove(t, plan.place!);
      } else {
        expect(plan.place).toBeNull();
      }
      expect(isLegal(t, plan.sow)).toBe(true);
    }
  }, 30_000);

  it.each(['easy', 'medium'] as AiLevel[])('%s plays the same turn for the same seed (reproducible bug reports)', (level) => {
    const rng = makeRng(4);
    let s = newGame();
    for (let i = 0; i < 20; i++) s = randomMove(s, rng);
    const a = planTurn(s, level, { seed: 99 });
    const b = planTurn(s, level, { seed: 99 });
    expect([b.place, b.sow]).toEqual([a.place, a.sow]);
  });

  it('refuses to plan a turn in a finished game', () => {
    const over = applyMove(darkCanWin(), { kind: 'place', cell: 0 });
    const won = applyMove(over, { kind: 'sow', from: 45, dir: [-1, 0] });
    expect(won.result).not.toBeNull();
    expect(() => planTurn(won, 'medium')).toThrow(/game is over/);
  });
});
