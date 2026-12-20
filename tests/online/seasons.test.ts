/**
 * Monthly seasons (src/online/seasons.ts): the month a date falls in, days
 * left, trophy labels, the best trophy, and the signed-in player's place.
 */
import { describe, expect, it } from 'vitest';
import type { Gain } from '../../src/online/leaderboards';
import { bestTrophy, daysLeft, ordinal, seasonOf, seasonStanding, trophyText, type Trophy } from '../../src/online/seasons';

describe('seasons', () => {
  it('covers a calendar month in UTC', () => {
    const s = seasonOf(new Date('2026-12-18T05:00:00Z'));
    expect(s.start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(s.end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(s.name).toBe('December 2026');
  });

  it('counts the days left, a part day as a whole one', () => {
    const s = seasonOf(new Date('2026-12-18T05:00:00Z'));
    expect(daysLeft(s, new Date('2026-12-18T05:00:00Z'))).toBe(14);
    expect(daysLeft(s, new Date('2026-12-31T23:00:00Z'))).toBe(1);
  });
});

describe('trophies', () => {
  const t = (place: number, season: string): Trophy => ({ player: 'p', place, season });

  it('names places and seasons', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
    expect(trophyText(t(2, '2026-11-01'))).toBe('2nd in the November 2026 season');
  });

  it('picks the best place, then the most recent season', () => {
    expect(bestTrophy([])).toBeNull();
    expect(bestTrophy([t(2, '2026-11-01'), t(1, '2026-09-01'), t(1, '2026-10-01')])).toEqual(t(1, '2026-10-01'));
  });
});

describe('season standing', () => {
  const g = (player: string, gain: number, matches: number): Gain => ({ player, gain, matches, place: 0 });
  const gains = [g('a', 60, 5), g('b', 40, 2), g('me', 30, 4), g('c', 30, 3), g('d', -10, 6)];

  it('places a player among those with enough matches; ties share the place', () => {
    expect(seasonStanding(gains, 'me')).toEqual({ gain: 30, matches: 4, place: 2 });
    expect(seasonStanding(gains, 'd')).toEqual({ gain: -10, matches: 6, place: 4 });
  });

  it('gives no place with too few matches, and nothing without a match', () => {
    expect(seasonStanding(gains, 'b')).toEqual({ gain: 40, matches: 2, place: null });
    expect(seasonStanding(gains, 'nobody')).toBeNull();
  });
});
