/**
 * Rank tiers (src/online/tiers.ts): which tier a rating falls in, who is
 * still unranked, the points to the next tier and the progress bar.
 */
import { describe, expect, it } from 'vitest';
import { LEADERBOARD_MIN_MATCHES, START_RATING } from '../../src/shared/rating';
import { TIERS, nextTier, playerTier, tierOf, tierProgress } from '../../src/online/tiers';

describe('rank tiers', () => {
  it('puts each rating in the band that starts at or below it', () => {
    expect(tierOf(100).id).toBe('bronze');
    expect(tierOf(1099).id).toBe('bronze');
    expect(tierOf(1100).id).toBe('silver');
    expect(tierOf(START_RATING).id).toBe('silver');
    expect(tierOf(1300).id).toBe('gold');
    expect(tierOf(1500).id).toBe('lapis');
    expect(tierOf(2400).id).toBe('master');
  });

  it('lists tiers lowest first with rising minimums', () => {
    for (let i = 1; i < TIERS.length; i++) expect(TIERS[i].min).toBeGreaterThan(TIERS[i - 1].min);
  });

  it('leaves players with too few rated matches unranked', () => {
    expect(playerTier(1400, LEADERBOARD_MIN_MATCHES - 1)).toBeNull();
    expect(playerTier(1400, LEADERBOARD_MIN_MATCHES)?.id).toBe('gold');
  });

  it('counts the points to the next tier, and none at the top', () => {
    expect(nextTier(1238)).toEqual({ tier: TIERS[2], pointsToGo: 62 });
    expect(nextTier(1700)).toBeNull();
  });

  it('measures progress through a tier from 0 to 1', () => {
    expect(tierProgress(1100)).toBe(0);
    expect(tierProgress(1200)).toBe(0.5);
    expect(tierProgress(1050)).toBe(0.5); // Bronze is measured over the 100 points below Silver
    expect(tierProgress(400)).toBe(0);
    expect(tierProgress(1900)).toBe(1);
  });
});
