/**
 * The local game's logic, pulled out of GameController so it runs without a
 * page: the turn history and Undo (src/game/history), online sync planning
 * (src/game/onlineSync), reward counting for games against the computer
 * (src/game/botTally), saved settings (src/game/settings) and the board
 * overlay (src/ui/board/overlay).
 */
import { describe, expect, it } from 'vitest';
import {
  RING_CELLS, applyMove, legalMoves, legalSows, newGame, type GameState, type Move,
} from '../src/core';
import { botGameResult, freshTally, tallyAfterSettings } from '../src/game/botTally';
import { GameHistory } from '../src/game/history';
import { planSync } from '../src/game/onlineSync';
import { DEFAULT_SETTINGS, isComputer, parseSettings, type Settings } from '../src/game/settings';
import { buildOverlay, sowOrigins } from '../src/ui/board/overlay';
import { makeState } from './helpers';

/** Plays `turns` full turns (place + sow) into `history`, always taking the first legal move. */
function playTurns(history: GameHistory, turns: number): void {
  for (let t = 0; t < turns; t++) {
    for (let half = 0; half < 2 && history.state.phase !== 'over'; half++) {
      const move = legalMoves(history.state)[0];
      history.commit(move, applyMove(history.state, move));
    }
  }
}

describe('GameHistory', () => {
  it('records a turn once it is complete, with its log line and last-move marks', () => {
    const h = new GameHistory();
    const place = legalMoves(h.state)[0] as Extract<Move, { kind: 'place' }>;
    expect(h.commit(place, applyMove(h.state, place))).toBe(false);
    expect(h.placedThisTurn).toBe(place.cell);
    expect(h.records).toHaveLength(0);

    const sow = legalSows(h.state)[0];
    h.commit(sow, applyMove(h.state, sow));
    expect(h.records).toHaveLength(1);
    expect(h.logLines[0][0]).toMatch(/^1\. Dark: place .+, sow .+→/);
    expect(h.lastRecord).toMatchObject({ place: place.cell, from: sow.from });
    expect(h.placedThisTurn).toBeNull();
    expect(h.halfMoves).toEqual([place, sow]);
    expect(h.turnStarts).toHaveLength(2);
  });

  it('reports the move that ends the game, and only that one', () => {
    const h = new GameHistory();
    let ended = 0;
    while (h.state.phase !== 'over') {
      const move = legalMoves(h.state)[0];
      if (h.commit(move, applyMove(h.state, move))) ended++;
    }
    expect(ended).toBe(1);
  });

  it('undoes in hot seat to the start of the current turn, then turn by turn', () => {
    const h = new GameHistory();
    playTurns(h, 3);
    expect(h.undoTarget('hotseat', 0)).toBe(2);
    // Mid-turn (a bead placed), Undo goes back to the start of that turn.
    const place = legalMoves(h.state)[0];
    h.commit(place, applyMove(h.state, place));
    expect(h.undoTarget('hotseat', 0)).toBe(3);
    h.undoTo(3);
    expect(h.halfMoves).toHaveLength(6);
    expect(h.placedThisTurn).toBeNull();
    expect(h.state).toBe(h.turnStarts[3]);
  });

  it('undoes against the computer to the human\'s last turn, and never online', () => {
    const h = new GameHistory();
    playTurns(h, 4);
    // Turns alternate Dark, Light, Dark, Light; Dark (0) is the human.
    expect(h.undoTarget('ai', 0)).toBe(2);
    expect(h.undoTarget('ai', 1)).toBe(3);
    expect(h.undoTarget('online', 0)).toBe(-1);
    h.undoTo(2);
    expect(h.records).toHaveLength(2);
    expect(h.logLines).toHaveLength(2);
    expect(h.halfMoves).toHaveLength(4);
  });

  it('has nothing to undo at the opening position', () => {
    expect(new GameHistory().undoTarget('hotseat', 0)).toBe(-1);
  });

  it('resets to the opening position', () => {
    const h = new GameHistory();
    playTurns(h, 2);
    h.reset();
    expect(h.state).toEqual(newGame());
    expect([h.records, h.halfMoves, h.logLines]).toEqual([[], [], []]);
    expect(h.turnStarts).toEqual([h.state]);
  });
});

describe('planSync', () => {
  const a: Move = { kind: 'place', cell: 1 };
  const b: Move = { kind: 'sow', from: 1, dir: [1, 0] };
  const c: Move = { kind: 'place', cell: 2 };

  it('animates the server\'s new moves when they extend the board', () => {
    expect(planSync([a], [a, b, c], false)).toEqual({ kind: 'animate', extra: [b, c] });
  });

  it('ignores an older snapshot that is only behind the board', () => {
    expect(planSync([a, b], [a], false)).toEqual({ kind: 'redraw' });
    expect(planSync([a, b], [a, b], false)).toEqual({ kind: 'redraw' });
  });

  it('reloads when the lists disagree, or when forced and the lengths differ', () => {
    expect(planSync([a, b], [a, c], false)).toEqual({ kind: 'reload' });
    expect(planSync([a, b], [a], true)).toEqual({ kind: 'reload' });
    expect(planSync([a], [a], true)).toEqual({ kind: 'redraw' });
  });
});

describe('bot tally', () => {
  const vsHard: Settings = { mode: 'ai', humanSide: 0, level: 'hard' };

  it('counts a straight game against the computer at its level', () => {
    const tally = freshTally(vsHard);
    expect(botGameResult(tally, vsHard, 0)).toEqual({ level: 'hard', won: true });
    expect(botGameResult(tally, vsHard, 1)).toEqual({ level: 'hard', won: false });
    expect(botGameResult(tally, vsHard, null)).toEqual({ level: 'hard', won: false });
  });

  it('counts at the easiest level chosen during the game', () => {
    const easy = { ...vsHard, level: 'easy' as const };
    const tally = tallyAfterSettings(tallyAfterSettings(freshTally(vsHard), vsHard, easy), easy, vsHard);
    expect(botGameResult(tally, vsHard, 0)).toEqual({ level: 'easy', won: true });
  });

  it('stops counting after a change of side or mode, and after it was reported', () => {
    const swapped = { ...vsHard, humanSide: 1 as const };
    expect(botGameResult(tallyAfterSettings(freshTally(vsHard), vsHard, swapped), swapped, 1)).toBeNull();
    const hotseat = { ...vsHard, mode: 'hotseat' as const };
    const back = tallyAfterSettings(tallyAfterSettings(freshTally(vsHard), vsHard, hotseat), hotseat, vsHard);
    expect(botGameResult(back, vsHard, 0)).toBeNull();
    expect(botGameResult({ ...freshTally(vsHard), reported: true }, vsHard, 0)).toBeNull();
    expect(botGameResult(freshTally(hotseat), hotseat, 0)).toBeNull();
  });
});

describe('isComputer', () => {
  it('is true only for the side the human does not play against the computer', () => {
    expect(isComputer({ mode: 'ai', humanSide: 0, level: 'easy' }, 1)).toBe(true);
    expect(isComputer({ mode: 'ai', humanSide: 0, level: 'easy' }, 0)).toBe(false);
    expect(isComputer({ mode: 'hotseat', humanSide: 0, level: 'easy' }, 1)).toBe(false);
  });
});

describe('parseSettings', () => {
  it('reads saved settings and fills gaps with the defaults', () => {
    expect(parseSettings('{"mode":"hotseat","humanSide":1,"level":"hard"}', false)).toEqual({ mode: 'hotseat', humanSide: 1, level: 'hard' });
    expect(parseSettings('{"level":"easy"}', false)).toEqual({ mode: 'ai', humanSide: 0, level: 'easy' });
  });

  it('keeps online mode only when this build has online play', () => {
    expect(parseSettings('{"mode":"online"}', true).mode).toBe('online');
    expect(parseSettings('{"mode":"online"}', false).mode).toBe('ai');
  });

  it('falls back to the defaults for nothing saved or unreadable JSON', () => {
    expect(parseSettings(null, true)).toBe(DEFAULT_SETTINGS);
    expect(parseSettings('{not json', true)).toBe(DEFAULT_SETTINGS);
  });
});

describe('buildOverlay', () => {
  /** The overlay for `state` with nothing selected and no history. */
  const plain = (state: GameState, interactive = true) =>
    buildOverlay({ state, lastRecord: undefined, placedThisTurn: null, interactive, selected: null, preview: null });

  it('offers every ring cell while placing, and nothing when the human may not act', () => {
    expect(plain(newGame()).targets).toEqual(RING_CELLS);
    expect(plain(newGame(), false).targets).toEqual([]);
  });

  it('offers the sow origins, then arrows for the chosen one and a ghost for the previewed direction', () => {
    const state = makeState([['e5', 3, 0]], { phase: 'sow' });
    expect(plain(state).targets).toEqual(sowOrigins(state));
    const from = sowOrigins(state)[0];
    const enabled = (preview: number | null) =>
      buildOverlay({ state, lastRecord: undefined, placedThisTurn: null, interactive: true, selected: from, preview });
    const picked = enabled(null);
    expect(picked.selected).toBe(from);
    expect(picked.targets).not.toContain(from);
    expect(picked.arrows).toHaveLength(8);
    const dir = picked.arrows.find((a) => a.enabled)!.dir;
    expect(enabled(dir).ghost).toMatchObject({ player: 0, dir });
    expect(enabled(dir).ghost!.path.length).toBeGreaterThan(0);
  });

  it('marks the previous turn, but not its placement once a new bead is placed', () => {
    const lastRecord = { lines: [], place: 5, from: 40, path: [41, 42] };
    const input = { state: newGame(), lastRecord, interactive: false, selected: null, preview: null };
    expect(buildOverlay({ ...input, placedThisTurn: null })).toMatchObject({ lastPlace: 5, lastSow: { from: 40, path: [41, 42] } });
    expect(buildOverlay({ ...input, placedThisTurn: 7 }).lastPlace).toBeNull();
  });
});
