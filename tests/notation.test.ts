/**
 * The move log and status text in src/game/notation.ts: sow and turn
 * notation, the turn counter through the placing turns and the sow-only
 * rounds, the step prompt, and the end-of-game explanation for every way a
 * game can end. These strings are what players read, so they must match the
 * rules engine's numbers.
 */
import { describe, expect, it } from 'vitest';
import { cellAt, newGame, parseCell, type GameState } from '../src/core';
import { formatPass, formatSow, formatTurn, resultText, stepText, turnCounter } from '../src/game/notation';
import { makeState } from './helpers';

describe('move notation', () => {
  it('writes a sow as cell, arrow, direction and the number of beads lifted', () => {
    expect(formatSow({ kind: 'sow', from: parseCell('e6'), dir: [-1, 1] }, 3)).toBe('e6→NE x3');
    expect(formatSow({ kind: 'sow', from: cellAt(9, 4), dir: [-1, 0] }, 1)).toBe('ring(9,4)→N x1');
  });

  it('writes a whole turn, leaving out the placement once the supply is empty', () => {
    expect(formatTurn(12, 0, cellAt(0, 3), 'e6→NE x3')).toBe('12. Dark: place ring(0,3), sow e6→NE x3');
    expect(formatTurn(60, 1, null, 'd4→S x2')).toBe('60. Light: sow d4→S x2');
    expect(formatPass(61, 0)).toBe('61. Dark: no legal sow — passes');
  });
});

describe('turn counter', () => {
  it('counts turns out of 76 while beads are being placed', () => {
    expect(turnCounter(makeState([], { turnsPlayed: 0 }))).toEqual({ main: 'Turn 1 of 76', sub: 'Placing beads on the entry ring' });
  });

  it('counts the 10 sow-only rounds once both supplies are empty', () => {
    const sowOnly = (turnsPlayed: number): GameState => makeState([], { supply: [0, 0], turnsPlayed, phase: 'sow' });
    expect(turnCounter(sowOnly(56))).toEqual({ main: 'Turn 57 of 76', sub: 'Sow-only round 1 of 10' });
    expect(turnCounter(sowOnly(57)).sub).toBe('Sow-only round 1 of 10');
    expect(turnCounter(sowOnly(58)).sub).toBe('Sow-only round 2 of 10');
    expect(turnCounter(sowOnly(75))).toEqual({ main: 'Turn 76 of 76', sub: 'Sow-only round 10 of 10' });
    // After the last turn the counter stays on the last turn rather than reading "77 of 76".
    expect(turnCounter(sowOnly(76))).toEqual({ main: 'Turn 76 of 76', sub: 'Sow-only round 10 of 10' });
  });

  it('follows a rule variant instead of the rulebook numbers', () => {
    // 6 beads each and 3 sow-only rounds: 12 placing turns, 18 in all.
    const variant = (turnsPlayed: number): GameState =>
      ({ ...newGame({ beadsPerPlayer: 6, wellsToWin: 5, extraRounds: 3 }), supply: [0, 0], turnsPlayed, phase: 'sow' });
    expect(turnCounter(variant(12))).toEqual({ main: 'Turn 13 of 18', sub: 'Sow-only round 1 of 3' });
    expect(turnCounter(variant(17))).toEqual({ main: 'Turn 18 of 18', sub: 'Sow-only round 3 of 3' });
  });
});

describe('step prompt', () => {
  it('tells the mover what to do in each phase', () => {
    expect(stepText(makeState([]))).toBe('Dark — place a bead on the blue ring');
    expect(stepText(makeState([], { phase: 'sow', toMove: 1 }))).toBe('Light — sow: pick a cell, then a direction');
    expect(stepText(makeState([], { phase: 'over', result: { winner: 0, reason: 'wells' } }))).toBe('Game over');
  });
});

describe('end-of-game explanation', () => {
  it('is empty while the game goes on', () => {
    expect(resultText(makeState([]))).toEqual({ title: '', detail: '' });
  });

  it('explains a wells win', () => {
    const s = makeState([], { phase: 'over', result: { winner: 1, reason: 'wells' } });
    expect(resultText(s)).toEqual({ title: 'Light wins', detail: 'Light holds 5 of the 8 wells at the end of the turn.' });
  });

  it('explains a win on squares with the real square counts', () => {
    const s = makeState([['a1', 1, 0], ['b1', 1, 0], ['c1', 0, 5]], { phase: 'over', result: { winner: 0, reason: 'squares' } });
    expect(resultText(s).detail).toBe('After the final sow-only round, Dark owns more squares (2–1, Dark–Light).');
  });

  it('explains a win on beads, and a draw, with the tiebreak counts', () => {
    const beads = makeState([['a1', 1, 0], ['c1', 0, 5]], { phase: 'over', result: { winner: 1, reason: 'beads' } });
    expect(resultText(beads)).toEqual({
      title: 'Light wins',
      detail: 'Squares tied 1–1; Light has more beads on its own squares (1–5, Dark–Light).',
    });
    const draw = makeState([['a1', 2, 0], ['c1', 0, 2]], { phase: 'over', result: { winner: null, reason: 'draw' } });
    expect(resultText(draw)).toEqual({
      title: 'A draw',
      detail: 'Squares are level at 1–1 and so are beads on owned squares (2–2).',
    });
  });
});
