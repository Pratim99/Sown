/**
 * Unit tests for the best-of-5 match rules shared by server and browser
 * (src/shared/match.ts): colours, points, and when a match is decided.
 */
import { describe, expect, it } from 'vitest';
import {
  MATCH_GAMES, addGameResult, formatPoints, leaderOf, matchOutcome, otherRole, roleOf, roleOnSide, sideOfA,
} from '../../src/shared/match';

describe('match colours', () => {
  it('swaps colours every game, starting from the creator\'s choice', () => {
    expect([1, 2, 3, 4, 5].map((n) => sideOfA(0, n))).toEqual([0, 1, 0, 1, 0]);
    expect([1, 2, 3, 4, 5].map((n) => sideOfA(1, n))).toEqual([1, 0, 1, 0, 1]);
    expect(roleOnSide(0, 1, 0)).toBe('a');
    expect(roleOnSide(0, 2, 0)).toBe('b');
  });

  it('finds a player\'s role', () => {
    const m = { player_a: 'alice', player_b: 'bob' };
    expect(roleOf(m, 'alice')).toBe('a');
    expect(roleOf(m, 'bob')).toBe('b');
    expect(roleOf(m, 'carol')).toBeNull();
    expect(roleOf({ player_a: 'alice', player_b: null }, null)).toBeNull();
    expect(otherRole('a')).toBe('b');
    expect(leaderOf([3, 1])).toBe('a');
    expect(leaderOf([2, 2])).toBeNull();
  });
});

describe('match points', () => {
  it('credits the winner by role, not by colour', () => {
    // A plays Dark in game 1 and Light in game 2: Dark winning both is 1–1.
    let p = addGameResult([0, 0], 0, 1, 0);
    expect(p).toEqual([2, 0]);
    p = addGameResult(p, 0, 2, 0);
    expect(p).toEqual([2, 2]);
    expect(addGameResult(p, 0, 3, null)).toEqual([3, 3]);
  });

  it('ends a match as soon as the leader cannot be caught', () => {
    expect(matchOutcome([4, 0], 2)).toBeNull(); // 2–0: three games left, 2 could be made up
    expect(matchOutcome([6, 0], 3)).toEqual({ winner: 'a' }); // 3–0
    expect(matchOutcome([2, 4], 3)).toBeNull(); // 1–2
    expect(matchOutcome([2, 6], 4)).toEqual({ winner: 'b' }); // 1–3
    expect(matchOutcome([4, 4], 4)).toBeNull(); // 2–2 goes to game 5
    expect(matchOutcome([5, 1], 3)).toBeNull(); // 2½–½: B can still draw the match 2½–2½
    expect(matchOutcome([5, 1], 4)).toEqual({ winner: 'a' }); // 2½–½ with one game left
  });

  it('counts draws and decides after the fifth game', () => {
    expect(matchOutcome([5, 5], MATCH_GAMES)).toEqual({ winner: null });
    expect(matchOutcome([6, 4], MATCH_GAMES)).toEqual({ winner: 'a' });
    expect(matchOutcome([3, 3], 3)).toBeNull();
    expect(formatPoints(5)).toBe('2½');
    expect(formatPoints(1)).toBe('½');
    expect(formatPoints(4)).toBe('2');
    expect(formatPoints(0)).toBe('0');
  });

  it('never needs more than five games, whatever the results', () => {
    // Every sequence of win / loss / draw for five games is decided by the end.
    const outcomes = [0, 1, null] as const;
    let sequences = 0;
    const walk = (points: [number, number], played: number): void => {
      const done = matchOutcome(points, played);
      if (done) {
        sequences++;
        return;
      }
      expect(played).toBeLessThan(MATCH_GAMES);
      for (const w of outcomes) walk(addGameResult(points, 0, played + 1, w), played + 1);
    };
    walk([0, 0], 0);
    expect(sequences).toBeGreaterThan(0);
  });
});
