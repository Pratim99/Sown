/**
 * The rating rules in src/online/rating.ts: match scores by margin,
 * provisional and established K-factors, the rating floor and the "?" shown
 * on provisional ratings. The database applies the same rules (rate_match);
 * tests/online/rankedMatch.integration.test.ts checks it agrees.
 */
import { describe, expect, it } from 'vitest';
import {
  ESTABLISHED_K, PROVISIONAL_K, PROVISIONAL_MATCHES, RATING_FLOOR,
  expectedScore, formatRating, isProvisional, kFactor, matchScore, ratingChange,
} from '../../src/online/rating';

describe('match scores', () => {
  it('gives the winner their share of the points', () => {
    expect(matchScore([6, 0], { winner: 'a' }, false)).toBe(1);
    expect(matchScore([6, 2], { winner: 'a' }, false)).toBe(0.75);
    expect(matchScore([4, 6], { winner: 'b' }, false)).toBeCloseTo(0.4);
    // 2½–1½ after four games with a draw in them.
    expect(matchScore([5, 3], { winner: 'a' }, false)).toBe(0.625);
  });

  it('scores a drawn match 0.5 and a conceded one in full', () => {
    expect(matchScore([5, 5], { winner: null }, false)).toBe(0.5);
    expect(matchScore([4, 2], { winner: 'b' }, true)).toBe(0);
    expect(matchScore([0, 2], { winner: 'a' }, true)).toBe(1);
  });
});

describe('rating changes', () => {
  it('moves provisional players by K 40 and established ones by K 20', () => {
    expect(kFactor(0)).toBe(PROVISIONAL_K);
    expect(kFactor(PROVISIONAL_MATCHES - 1)).toBe(PROVISIONAL_K);
    expect(kFactor(PROVISIONAL_MATCHES)).toBe(ESTABLISHED_K);
    // Equal ratings, a 3–0 sweep: half of K either way.
    expect(ratingChange(1200, 0, 1200, 1)).toBe(20);
    expect(ratingChange(1200, 30, 1200, 1)).toBe(10);
    expect(ratingChange(1200, 30, 1200, 0)).toBe(-10);
  });

  it('rewards a close win less than a sweep', () => {
    expect(ratingChange(1200, 30, 1200, 0.6)).toBe(2);
    expect(ratingChange(1200, 30, 1200, 0.75)).toBe(5);
  });

  it('follows the Elo expectation', () => {
    expect(expectedScore(1200, 1200)).toBe(0.5);
    expect(expectedScore(1600, 1200)).toBeCloseTo(10 / 11);
    // A 400-point favourite who only edges a 3–2 loses rating.
    expect(ratingChange(1600, 30, 1200, 0.6)).toBeLessThan(0);
  });

  it('never takes a rating below the floor', () => {
    // Equal ratings, a provisional player swept: -20, cut to what is left above the floor.
    expect(ratingChange(RATING_FLOOR + 5, 0, RATING_FLOOR + 5, 0)).toBe(-5);
    expect(ratingChange(RATING_FLOOR, 0, RATING_FLOOR, 0)).toBe(0);
  });
});

describe('provisional ratings', () => {
  it('marks a rating with "?" until it is established', () => {
    expect(isProvisional(PROVISIONAL_MATCHES - 1)).toBe(true);
    expect(formatRating(1216, 1)).toBe('1216?');
    expect(formatRating(1500, PROVISIONAL_MATCHES)).toBe('1500');
  });
});

describe('rating properties', () => {
  it('is zero-sum between two players on the same K-factor (away from the floor)', () => {
    for (const [ra, rb] of [[1200, 1200], [1450, 1180], [990, 1720]]) {
      for (const score of [0, 0.4, 0.5, 0.6, 0.75, 1]) {
        for (const matches of [0, 30]) {
          const da = ratingChange(ra, matches, rb, score);
          const db = ratingChange(rb, matches, ra, 1 - score);
          // Each side is rounded on its own, so they can differ by one point at most.
          expect(Math.abs(da + db)).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('pays more for beating a stronger player than a weaker one, and costs less to lose to them', () => {
    expect(ratingChange(1200, 30, 1500, 1)).toBeGreaterThan(ratingChange(1200, 30, 1000, 1));
    expect(ratingChange(1200, 30, 1500, 0)).toBeGreaterThan(ratingChange(1200, 30, 1000, 0));
  });

  it('moves a provisional player twice as far as an established one in the same match', () => {
    // A newcomer (K 40) beats a veteran (K 20) at equal ratings: +20 for one, -10 for the other.
    expect(ratingChange(1200, 2, 1200, 1)).toBe(20);
    expect(ratingChange(1200, 40, 1200, 0)).toBe(-10);
  });

  it('scores a malformed decided match with no points as a full win or loss', () => {
    expect(matchScore([0, 0], { winner: 'a' }, false)).toBe(1);
    expect(matchScore([0, 0], { winner: 'b' }, false)).toBe(0);
  });
});
