/**
 * The Leaderboards tab's rules in src/online/leaderboards.ts: shared ranks on
 * ties, this week's climbers from rating_history rows, win rates and how
 * many matches a player needs to be listed, when a streak shows a flame. Also the tab chosen from the
 * page address (src/ui/TabBar.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  CLIMB_WINDOW_DAYS, HOT_STREAK, climbWindowStart, climbers, isHotStreak, matchesUntilListed, recordText, sharedRanks, winRate,
  type RatingChange,
} from '../../src/online/leaderboards';
import { LEADERBOARD_MIN_MATCHES } from '../../src/online/rating';
import { tabFromHash } from '../../src/ui/TabBar';

/** A rating_history row for `player` moving from `before` to `after`. */
function change(player: string, before: number, after: number): RatingChange {
  return { player, rating_before: before, rating_after: after, created_at: '2026-12-17T12:00:00Z' };
}

describe('shared ranks', () => {
  it('gives tied scores the same place and skips the places they fill', () => {
    expect(sharedRanks([1500, 1400, 1400, 1300])).toEqual([1, 2, 2, 4]);
    expect(sharedRanks([9, 9, 9])).toEqual([1, 1, 1]);
    expect(sharedRanks([])).toEqual([]);
  });
});

describe('climbers', () => {
  it('adds up each player\'s changes and lists gainers, biggest first', () => {
    const rows = [
      change('ana', 1200, 1230), change('ana', 1230, 1215), // +15 over 2 matches
      change('ben', 1300, 1340), // +40
      change('cat', 1250, 1230), // lost rating: not listed
    ];
    expect(climbers(rows, 10)).toEqual([
      { player: 'ben', gain: 40, matches: 1 },
      { player: 'ana', gain: 15, matches: 2 },
    ]);
  });

  it('breaks a tied gain by matches played, then keeps a stable order, and honours the limit', () => {
    const rows = [change('b', 1200, 1210), change('a', 1200, 1210), change('c', 1200, 1205), change('c', 1205, 1210)];
    expect(climbers(rows, 2).map((c) => c.player)).toEqual(['c', 'a']);
  });

  it('starts the window the right number of days back', () => {
    const now = new Date('2026-12-18T00:00:00Z');
    expect(now.getTime() - climbWindowStart(now).getTime()).toBe(CLIMB_WINDOW_DAYS * 86_400_000);
  });
});

describe('player numbers', () => {
  it('rounds win rates and handles no matches', () => {
    expect(winRate({ wins: 2, games_played: 3 })).toBe(67);
    expect(winRate({ wins: 0, games_played: 0 })).toBe(0);
  });

  it('counts the matches still needed to be listed', () => {
    expect(matchesUntilListed({ games_played: 0 })).toBe(LEADERBOARD_MIN_MATCHES);
    expect(matchesUntilListed({ games_played: LEADERBOARD_MIN_MATCHES + 3 })).toBe(0);
  });

  it('writes a record as wins, losses, draws', () => {
    expect(recordText({ wins: 12, losses: 5, draws: 1 })).toBe('12–5–1');
  });
});

describe('page tabs', () => {
  it('opens Leaderboards only for its own hash', () => {
    expect(tabFromHash('#leaderboards')).toBe('leaderboards');
    expect(tabFromHash('')).toBe('play');
    expect(tabFromHash('#access_token=abc')).toBe('play');
  });
});

describe('win streaks', () => {
  it('shows the flame from HOT_STREAK wins in a row', () => {
    expect(isHotStreak(HOT_STREAK - 1)).toBe(false);
    expect(isHotStreak(HOT_STREAK)).toBe(true);
  });
});
