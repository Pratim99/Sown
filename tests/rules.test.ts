/**
 * Rules tests for the pure Sown engine in src/core: setup, placement,
 * sowing, the line-must-fit rule, ownership, the wells win, the turn limit
 * and fallback scoring, supply-empty turns, cell naming, and the guarantees
 * of applyMove (throws on illegal moves, never mutates its input).
 */
import { describe, expect, it } from 'vitest';
import {
  CELL_COUNT, DIRECTIONS, FIELD_CELLS, INNER_WELLS, RING_CELLS, WELLS,
  applyMove, cellAt, cellName, cloneState, isLegal, isRing, legalMoves, legalPlacements, legalSows, newGame,
  ownerOf, parseCell, scoreFallback, squaresOwned, wellsOwned,
  type Direction, type GameState, type SowMove,
} from '../src/core';
import { makeRng } from '../src/ai/rng';
import { beadTotal, makeState } from './helpers';

const N: Direction = [-1, 0];
const E: Direction = [0, 1];

/** Shorthand for a sow move from a named field cell. */
function sow(from: string, dir: Direction): SowMove {
  return { kind: 'sow', from: parseCell(from), dir };
}

describe('new game', () => {
  it('starts empty with 28 beads each, Dark to place, and a 76-turn limit', () => {
    const s = newGame();
    expect(s.supply).toEqual([28, 28]);
    expect(s.turnLimit).toBe(76);
    expect(s.wellsToWin).toBe(5);
    expect(s.toMove).toBe(0);
    expect(s.phase).toBe('place');
    expect(s.turnsPlayed).toBe(0);
    expect(s.result).toBeNull();
    expect(s.beads).toHaveLength(CELL_COUNT);
    expect(s.beads.every(([a, b]) => a === 0 && b === 0)).toBe(true);
    expect(s.lastSower.every((x) => x === -1)).toBe(true);
  });

  it('has 36 ring cells, 64 field cells and 8 wells on the field', () => {
    expect(RING_CELLS).toHaveLength(36);
    expect(FIELD_CELLS).toHaveLength(64);
    expect(new Set(WELLS).size).toBe(8);
    for (const w of WELLS) expect(isRing(w)).toBe(false);
  });
});

describe('placement', () => {
  it('is allowed on every ring cell and nowhere else', () => {
    const s = newGame();
    const moves = legalMoves(s);
    expect(moves).toHaveLength(36);
    expect(moves.every((m) => m.kind === 'place' && isRing(m.cell))).toBe(true);
    for (const c of FIELD_CELLS) expect(isLegal(s, { kind: 'place', cell: c })).toBe(false);
    expect(() => applyMove(s, { kind: 'place', cell: parseCell('d4') })).toThrow();
  });

  it('moves one bead from supply to the ring and switches to the sow phase', () => {
    const s = applyMove(newGame(), { kind: 'place', cell: 3 });
    expect(s.beads[3]).toEqual([1, 0]);
    expect(s.supply).toEqual([27, 28]);
    expect(s.phase).toBe('sow');
    expect(s.toMove).toBe(0);
    expect(legalMoves(s).every((m) => m.kind === 'sow')).toBe(true);
  });
});

describe('sowing', () => {
  it('drops one bead per cell along the line and leaves opponent beads alone', () => {
    const s = makeState([['c4', 3, 0], ['e4', 0, 2]], { phase: 'sow' });
    const t = applyMove(s, sow('c4', E));
    expect(t.beads[parseCell('c4')]).toEqual([0, 0]);
    expect(t.beads[parseCell('d4')]).toEqual([1, 0]);
    expect(t.beads[parseCell('e4')]).toEqual([1, 2]);
    expect(t.beads[parseCell('f4')]).toEqual([1, 0]);
    expect(t.beads[parseCell('g4')]).toEqual([0, 0]);
    for (const n of ['d4', 'e4', 'f4']) expect(t.lastSower[parseCell(n)]).toBe(0);
    expect(beadTotal(t, 0)).toBe(beadTotal(s, 0));
    expect(beadTotal(t, 1)).toBe(beadTotal(s, 1));
    // The turn is over: Light to place.
    expect(t.toMove).toBe(1);
    expect(t.phase).toBe('place');
    expect(t.turnsPlayed).toBe(1);
  });

  it('can sow from the ring onto the field', () => {
    const ringCell = cellAt(9, 4);
    const s = makeState([[ringCell, 2, 0]], { phase: 'sow' });
    const t = applyMove(s, { kind: 'sow', from: ringCell, dir: N });
    expect(t.beads[cellAt(8, 4)]).toEqual([1, 0]);
    expect(t.beads[cellAt(7, 4)]).toEqual([1, 0]);
  });

  it('requires the whole line to fit on the board', () => {
    // d7 is row 2: two steps north reach the ring (row 0), a third would fall off.
    const four = makeState([['d7', 4, 0]], { phase: 'sow' });
    expect(isLegal(four, sow('d7', N))).toBe(false);
    expect(() => applyMove(four, sow('d7', N))).toThrow();
    expect(legalSows(four).some((m) => m.dir === DIRECTIONS[0])).toBe(false);
    const two = makeState([['d7', 2, 0]], { phase: 'sow' });
    expect(isLegal(two, sow('d7', N))).toBe(true);
    const t = applyMove(two, sow('d7', N));
    expect(t.beads[cellAt(1, 4)]).toEqual([1, 0]);
    expect(t.beads[cellAt(0, 4)]).toEqual([1, 0]);
  });

  it('only sows the mover\'s own beads', () => {
    const s = makeState([['c4', 0, 3]], { phase: 'sow', toMove: 0 });
    expect(legalSows(s)).toHaveLength(0);
    expect(isLegal(s, sow('c4', E))).toBe(false);
  });
});

describe('ownership', () => {
  it('goes to the strict majority', () => {
    const s = makeState([['d4', 2, 1], ['e4', 1, 3]]);
    expect(ownerOf(s, parseCell('d4'))).toBe(0);
    expect(ownerOf(s, parseCell('e4'))).toBe(1);
    expect(ownerOf(s, parseCell('a1'))).toBeNull();
  });

  it('gives a tied well to whoever sowed onto it last', () => {
    const w = 'e6';
    expect(WELLS).toContain(parseCell(w));
    expect(ownerOf(makeState([[w, 2, 2, 0]]), parseCell(w))).toBe(0);
    expect(ownerOf(makeState([[w, 1, 1, 1]]), parseCell(w))).toBe(1);
  });

  it('a tied well changes hands when the opponent sows onto it', () => {
    // Light holds e6 by a margin of one; Dark sows one bead in and takes the tie.
    const s = makeState([['e6', 1, 2, 1], ['e5', 1, 0]], { phase: 'sow' });
    expect(ownerOf(s, parseCell('e6'))).toBe(1);
    const t = applyMove(s, sow('e5', N));
    expect(t.beads[parseCell('e6')]).toEqual([2, 2]);
    expect(ownerOf(t, parseCell('e6'))).toBe(0);
  });

  it('gives a tied plain square to nobody', () => {
    const s = makeState([['d4', 2, 2, 0]]);
    expect(ownerOf(s, parseCell('d4'))).toBeNull();
  });

  it('never gives a ring cell to anybody', () => {
    const s = makeState([[0, 5, 0], [cellAt(4, 9), 0, 3]]);
    expect(ownerOf(s, 0)).toBeNull();
    expect(ownerOf(s, cellAt(4, 9))).toBeNull();
    expect(squaresOwned(s, 0)).toBe(0);
    expect(squaresOwned(s, 1)).toBe(0);
  });
});

describe('wells win', () => {
  const outer: [string, number, number][] = [['b7', 2, 0], ['g7', 2, 0], ['b2', 2, 0], ['g2', 2, 0]];

  it('the mover wins at the end of the turn that gives them 5 wells', () => {
    const s = makeState([...outer, ['e5', 1, 0]], { phase: 'sow' });
    expect(wellsOwned(s, 0)).toBe(4);
    const t = applyMove(s, sow('e5', N));
    expect(wellsOwned(t, 0)).toBe(5);
    expect(t.result).toEqual({ winner: 0, reason: 'wells' });
    expect(t.phase).toBe('over');
    expect(legalMoves(t)).toHaveLength(0);
  });

  it('only the mover can win: the other player\'s 5 wells count at the end of THEIR turn', () => {
    const lightWells: [string, number, number][] = ['b7', 'g7', 'b2', 'g2', 'e6'].map((n) => [n, 0, 2]);
    const s = makeState([...lightWells, ['a1', 1, 0], ['h8', 0, 1]], { phase: 'sow', toMove: 0 });
    expect(wellsOwned(s, 1)).toBe(5);
    const t = applyMove(s, sow('a1', E));
    expect(t.result).toBeNull();
    expect(t.toMove).toBe(1);
    const u = applyMove(applyMove(t, { kind: 'place', cell: 0 }), sow('h8', [1, 0]));
    expect(u.result).toEqual({ winner: 1, reason: 'wells' });
  });
});

describe('turn limit and fallback scoring', () => {
  it('scores squares first', () => {
    const s = makeState([['a1', 1, 0], ['b1', 1, 0], ['c1', 0, 5]]);
    expect(scoreFallback(s)).toEqual({ winner: 0, reason: 'squares' });
  });

  it('then beads on your own squares', () => {
    const s = makeState([['a1', 1, 0], ['c1', 0, 5]]);
    expect(scoreFallback(s)).toEqual({ winner: 1, reason: 'beads' });
  });

  it('otherwise a draw', () => {
    const s = makeState([['a1', 2, 0], ['c1', 0, 2], ['d4', 3, 3]]);
    expect(scoreFallback(s)).toEqual({ winner: null, reason: 'draw' });
  });

  it('ends the game with the fallback score when the last turn is played', () => {
    const s = makeState([['a1', 2, 0], ['c3', 0, 1]], { phase: 'sow', turnsPlayed: 75 });
    const t = applyMove(s, sow('a1', E));
    expect(t.turnsPlayed).toBe(76);
    expect(t.phase).toBe('over');
    expect(t.result).toEqual({ winner: 0, reason: 'squares' });
  });
});

describe('supply-empty turns', () => {
  it('skip the placement and go straight to the sow', () => {
    const s = makeState([['a1', 1, 0], [0, 27, 0], ['h8', 0, 1]], { phase: 'sow', toMove: 1 });
    expect(s.supply).toEqual([0, 27]);
    const t = applyMove(s, sow('h8', [1, 0]));
    expect(t.toMove).toBe(0);
    expect(t.phase).toBe('sow');
    expect(legalMoves(t).every((m) => m.kind === 'sow')).toBe(true);
    expect(isLegal(t, { kind: 'place', cell: 0 })).toBe(false);
  });

  it('skip the whole turn when the player has no supply and no legal sow', () => {
    // 28 Dark beads on one square cannot fit in any direction.
    const s = makeState([['a1', 28, 0], ['h8', 0, 1]], { phase: 'sow', toMove: 1 });
    const t = applyMove(s, sow('h8', [1, 0]));
    expect(t.toMove).toBe(1);
    expect(t.phase).toBe('place');
    expect(t.turnsPlayed).toBe(2);
  });
});

describe('placements that would leave no legal sow', () => {
  /**
   * Plays the freeze line from the opening: Dark feeds the ring cell (0,1)
   * one bead per turn from (0,2) while Light shuffles beads into e1. After
   * nine turns Dark holds 9 beads on (0,1) and nothing else.
   */
  function feedNineBeads(): GameState {
    let s = newGame();
    for (let t = 0; t < 9; t++) {
      s = applyMove(s, { kind: 'place', cell: cellAt(0, 2) });
      s = applyMove(s, { kind: 'sow', from: cellAt(0, 2), dir: [0, -1] });
      s = applyMove(s, { kind: 'place', cell: cellAt(9, 5) });
      s = applyMove(s, { kind: 'sow', from: cellAt(9, 5), dir: [-1, 0] });
    }
    return s;
  }

  it('are refused, so a player cannot freeze the game mid-turn', () => {
    const s = feedNineBeads();
    expect(s.beads[cellAt(0, 1)]).toEqual([9, 0]);
    expect(s.toMove).toBe(0);
    expect(s.phase).toBe('place');
    // A 10th bead on (0,1) fits in no direction, and Dark has no other beads,
    // so after that placement Dark would have no legal move at all.
    const freeze = { kind: 'place', cell: cellAt(0, 1) } as const;
    expect(isLegal(s, freeze)).toBe(false);
    expect(() => applyMove(s, freeze)).toThrow(/Illegal move/);
    expect(legalPlacements(s)).not.toContain(cellAt(0, 1));
    expect(legalPlacements(s)).toHaveLength(RING_CELLS.length - 1);
  });

  it('never leave the mover without a legal move during random play', () => {
    const rng = makeRng(7);
    for (let game = 0; game < 40; game++) {
      let s = newGame();
      while (!s.result) {
        const moves = legalMoves(s);
        expect(moves.length).toBeGreaterThan(0);
        s = applyMove(s, moves[Math.floor(rng() * moves.length)]);
      }
    }
  });
});

describe('cell names', () => {
  it('round-trip between cellName and parseCell for every field square', () => {
    for (const c of FIELD_CELLS) expect(parseCell(cellName(c))).toBe(c);
    expect(cellName(cellAt(8, 1))).toBe('a1');
    expect(cellName(cellAt(1, 8))).toBe('h8');
  });

  it('name the 8 wells b7 g7 e6 c5 f4 d3 b2 g2', () => {
    expect(new Set(WELLS.map(cellName))).toEqual(new Set(['b7', 'g7', 'e6', 'c5', 'f4', 'd3', 'b2', 'g2']));
  });

  it('reject bad names and label ring cells separately', () => {
    expect(() => parseCell('i1')).toThrow();
    expect(() => parseCell('a9')).toThrow();
    expect(() => parseCell('a0')).toThrow();
    expect(cellName(0)).toBe('ring(0,0)');
  });
});

describe('applyMove', () => {
  it('throws on illegal moves', () => {
    const place = newGame();
    expect(() => applyMove(place, sow('d4', N))).toThrow(); // sow in the place phase
    const sowing = makeState([['d4', 1, 0]], { phase: 'sow' });
    expect(() => applyMove(sowing, { kind: 'place', cell: 0 })).toThrow(); // place in the sow phase
    expect(() => applyMove(sowing, sow('e4', N))).toThrow(); // empty cell
    const over: GameState = { ...sowing, phase: 'over', result: { winner: 0, reason: 'wells' } };
    expect(() => applyMove(over, sow('d4', N))).toThrow();
    const noSupply = makeState([['a1', 28, 0]]);
    expect(() => applyMove(noSupply, { kind: 'place', cell: 0 })).toThrow();
  });

  it('never mutates its input', () => {
    const s = makeState([['c4', 3, 0], ['e4', 0, 2]], { phase: 'sow' });
    const before = cloneState(s);
    applyMove(s, sow('c4', E));
    expect(s).toEqual(before);
    const p = newGame();
    const pBefore = cloneState(p);
    applyMove(p, { kind: 'place', cell: 5 });
    expect(p).toEqual(pBefore);
  });

  it('rejects a sow whose direction is not one of the 8 unit directions', () => {
    const s = makeState([['d4', 2, 0]], { phase: 'sow' });
    expect(isLegal(s, { kind: 'sow', from: parseCell('d4'), dir: [0, 0] })).toBe(false);
    expect(isLegal(s, { kind: 'sow', from: parseCell('d4'), dir: [0, 2] })).toBe(false);
  });

  it('rejects placements and sows on cells outside the grid', () => {
    const p = newGame();
    expect(isLegal(p, { kind: 'place', cell: 150 })).toBe(false);
    expect(isLegal(p, { kind: 'place', cell: 0.5 })).toBe(false);
    expect(() => applyMove(p, { kind: 'place', cell: 150 })).toThrow(/Illegal move/);
    const s = makeState([['d4', 2, 0]], { phase: 'sow' });
    expect(isLegal(s, { kind: 'sow', from: 150, dir: [0, 1] })).toBe(false);
  });
});

describe('the wells layout', () => {
  it('has no sowing line (any of the 8 directions, across the whole board) through more than two wells', () => {
    let most = 0;
    // Every full row, column and diagonal: from each cell, walk to the line's first cell, then collect to its last.
    for (let start = 0; start < CELL_COUNT; start++) {
      for (const dir of DIRECTIONS) {
        let r = Math.floor(start / 10);
        let c = start % 10;
        while (r - dir[0] >= 0 && r - dir[0] < 10 && c - dir[1] >= 0 && c - dir[1] < 10) {
          r -= dir[0];
          c -= dir[1];
        }
        const line: number[] = [];
        for (; r >= 0 && r < 10 && c >= 0 && c < 10; r += dir[0], c += dir[1]) line.push(cellAt(r, c));
        const wells = new Set(line.filter((cell) => WELLS.includes(cell)));
        expect(wells.size, `line through ${start} heading ${dir}`).toBeLessThanOrEqual(2);
        most = Math.max(most, wells.size);
      }
    }
    // The outer wells do share lines (b7 and g7 sit on one row), so the walk really finds pairs.
    expect(most).toBe(2);
  });

  it('keeps each inner pinwheel well off every sowing line through another well', () => {
    for (const inner of INNER_WELLS) {
      for (const other of WELLS) {
        if (other === inner) continue;
        const dr = Math.floor(other / 10) - Math.floor(inner / 10);
        const dc = (other % 10) - (inner % 10);
        expect(dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc), `${cellName(inner)} and ${cellName(other)}`).toBe(false);
      }
    }
  });
});

describe('end of game precedence', () => {
  it('a wells win on the very last turn beats the fallback count', () => {
    // Light owns more squares, but Dark completes 5 wells with the 76th turn.
    const s = makeState([
      ['b7', 2, 0], ['g7', 2, 0], ['b2', 2, 0], ['g2', 2, 0], ['e5', 1, 0],
      ['a1', 0, 1], ['b1', 0, 1], ['c1', 0, 1], ['d1', 0, 1], ['e1', 0, 1], ['f1', 0, 1],
    ], { phase: 'sow', turnsPlayed: 75 });
    expect(scoreFallback(applyMove(s, sow('e5', [0, 1])))).toEqual({ winner: 1, reason: 'squares' });
    const t = applyMove(s, sow('e5', N));
    expect(t.turnsPlayed).toBe(76);
    expect(t.result).toEqual({ winner: 0, reason: 'wells' });
  });

  it('a player who already holds 5 wells must still finish a turn to win', () => {
    // Dark owns 5 wells at the start of the turn but only wins once the sow ends it.
    const s = makeState([['b7', 2, 0], ['g7', 2, 0], ['b2', 2, 0], ['g2', 2, 0], ['e6', 2, 0], ['a1', 1, 0]]);
    expect(wellsOwned(s, 0)).toBe(5);
    expect(s.result).toBeNull();
    const placed = applyMove(s, { kind: 'place', cell: 0 });
    expect(placed.result).toBeNull();
    expect(applyMove(placed, sow('a1', E)).result).toEqual({ winner: 0, reason: 'wells' });
  });
});

describe('rule variants', () => {
  it('derive the supply, turn limit and wells target from the RuleConfig', () => {
    const s = newGame({ beadsPerPlayer: 10, wellsToWin: 4, extraRounds: 3 });
    expect(s.supply).toEqual([10, 10]);
    expect(s.turnLimit).toBe(2 * 10 + 2 * 3);
    expect(s.wellsToWin).toBe(4);
    // Four outer wells are enough to win under this variant.
    const t = makeState([['b7', 2, 0], ['g7', 2, 0], ['b2', 2, 0], ['g1', 1, 0]], { phase: 'sow', wellsToWin: 4 });
    expect(applyMove(t, sow('g1', N)).result).toEqual({ winner: 0, reason: 'wells' });
  });
});

describe('invariants over random play', () => {
  /** Every sow from every cell in every direction, legal or not. */
  function everySow(): SowMove[] {
    const out: SowMove[] = [];
    for (let from = 0; from < CELL_COUNT; from++) for (const dir of DIRECTIONS) out.push({ kind: 'sow', from, dir });
    return out;
  }
  const ALL_SOWS = everySow();

  it('legalMoves and isLegal agree exactly, so the server (isLegal) accepts every move the board offers (legalMoves)', () => {
    const rng = makeRng(11);
    for (let game = 0; game < 6; game++) {
      let s = newGame();
      while (!s.result) {
        const offered = legalMoves(s);
        const key = (m: { kind: string }) => JSON.stringify(m);
        const offeredKeys = new Set(offered.map(key));
        if (s.phase === 'place') {
          for (let cell = 0; cell < CELL_COUNT; cell++) {
            const m = { kind: 'place', cell } as const;
            expect(isLegal(s, m)).toBe(offeredKeys.has(key(m)));
          }
        } else {
          for (const m of ALL_SOWS) expect(isLegal(s, m)).toBe(offeredKeys.has(key(m)));
        }
        s = applyMove(s, offered[Math.floor(rng() * offered.length)]);
      }
    }
  });

  it('conserve beads, keep supplies and the schedule consistent, and end with a result that matches the board', () => {
    const rng = makeRng(23);
    const reasons = new Set<string>();
    for (let game = 0; game < 60; game++) {
      let s = newGame();
      while (!s.result) {
        // A turn starts with a placement exactly when the mover still has supply; with none, it is sow-only.
        if (s.phase === 'place') expect(s.supply[s.toMove]).toBeGreaterThan(0);
        if (s.supply[s.toMove] === 0) expect(s.phase).toBe('sow');
        expect(s.turnsPlayed).toBeLessThan(s.turnLimit);
        const moves = legalMoves(s);
        s = applyMove(s, moves[Math.floor(rng() * moves.length)]);
        for (const p of [0, 1] as const) {
          expect(beadTotal(s, p)).toBe(28);
          expect(s.supply[p]).toBeGreaterThanOrEqual(0);
        }
        for (let c = 0; c < CELL_COUNT; c++) {
          // A cell with beads on it has been sown onto, unless the beads are on the ring (placed there).
          if (!isRing(c) && s.beads[c][0] + s.beads[c][1] > 0) expect(s.lastSower[c]).not.toBe(-1);
        }
      }
      expect(s.phase).toBe('over');
      expect(legalMoves(s)).toEqual([]);
      reasons.add(s.result.reason);
      if (s.result.reason === 'wells') {
        expect(s.result.winner).not.toBeNull();
        expect(wellsOwned(s, s.result.winner!)).toBeGreaterThanOrEqual(5);
      } else {
        expect(s.turnsPlayed).toBe(s.turnLimit);
        expect(s.result).toEqual(scoreFallback(s));
      }
    }
    // Random play almost never wins on wells (the hand-made wells tests above cover that), but it must reach the count.
    expect([...reasons].some((r) => r !== 'wells')).toBe(true);
  });
});
