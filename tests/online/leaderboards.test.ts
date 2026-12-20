/**
 * The Leaderboards tab's rules in src/online/leaderboards.ts: shared ranks on
 * ties, the "This week" window, win rates and how
 * many matches a player needs to be listed, when a streak shows a flame. Also the tab chosen from the
 * page address (src/ui/TabBar.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  CLIMB_WINDOW_DAYS, HOT_STREAK, boardScore, climbWindowStart, isHotStreak, matchesUntilListed, recordText, sharedRanks, winRate,
} from '../../src/online/leaderboards';
import { LEADERBOARD_MIN_MATCHES } from '../../src/shared/rating';
import { tabFromHash } from '../../src/ui/TabBar';

describe('shared ranks', () => {
  it('gives tied scores the same place and skips the places they fill', () => {
    expect(sharedRanks([1500, 1400, 1400, 1300])).toEqual([1, 2, 2, 4]);
    expect(sharedRanks([9, 9, 9])).toEqual([1, 1, 1]);
    expect(sharedRanks([])).toEqual([]);
  });
});

describe('this week', () => {
  it('starts the window the right number of days back', () => {
    const now = new Date('2026-12-18T00:00:00Z');
    expect(now.getTime() - climbWindowStart(now).getTime()).toBe(CLIMB_WINDOW_DAYS * 86_400_000);
  });
});

describe('board scores', () => {
  it('ranks the rating board by rating and the wins board by matches won', () => {
    const p = { rating: 1432, wins: 17 } as Parameters<typeof boardScore>[1];
    expect(boardScore('rating', p)).toBe(1432);
    expect(boardScore('wins', p)).toBe(17);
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
