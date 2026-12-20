/**
 * Rank tiers: named bands of rating, shown as a badge next to a player's
 * name and in their standing card with the points still needed for the next
 * tier. They give every player a near goal, not only the top of the board.
 *
 * Tiers follow rating alone (rating.ts); a player needs
 * LEADERBOARD_MIN_MATCHES rated matches before they get one, so a few lucky
 * first wins cannot place a newcomer. Everyone starts at 1200, in Silver, so
 * a few wins reach Gold and a few losses drop to Bronze.
 */
import { LEADERBOARD_MIN_MATCHES } from '../shared/rating';

/** The tiers, lowest first. */
export type TierId = 'bronze' | 'silver' | 'gold' | 'lapis' | 'master';

/** One tier: its name and the lowest rating it covers. */
export interface Tier {
  id: TierId;
  name: string;
  /** Lowest rating in this tier (inclusive). */
  min: number;
}

/** Every tier, lowest first; each runs up to the next one's `min`. */
export const TIERS: readonly Tier[] = [
  { id: 'bronze', name: 'Bronze', min: 0 },
  { id: 'silver', name: 'Silver', min: 1100 },
  { id: 'gold', name: 'Gold', min: 1300 },
  { id: 'lapis', name: 'Lapis', min: 1500 },
  { id: 'master', name: 'Master', min: 1700 },
];

/** The tier a rating falls in. */
export function tierOf(rating: number): Tier {
  let found = TIERS[0];
  for (const tier of TIERS) if (rating >= tier.min) found = tier;
  return found;
}

/**
 * A player's tier, or null while they have fewer than
 * LEADERBOARD_MIN_MATCHES rated matches (they are "unranked").
 */
export function playerTier(rating: number, ratedMatches: number): Tier | null {
  return ratedMatches < LEADERBOARD_MIN_MATCHES ? null : tierOf(rating);
}

/** The tier above `rating`'s and the points still needed to reach it, or null at the top tier. */
export function nextTier(rating: number): { tier: Tier; pointsToGo: number } | null {
  const above = TIERS.find((t) => t.min > rating);
  return above ? { tier: above, pointsToGo: above.min - rating } : null;
}

/**
 * How far through its tier a rating is, from 0 to 1 (1 at the top tier).
 * Drives the progress bar in the standing card.
 */
export function tierProgress(rating: number): number {
  const tier = tierOf(rating);
  const next = nextTier(rating);
  if (!next) return 1;
  // Bronze has no real floor; measure it from 100 below Silver's start.
  const floor = tier.id === 'bronze' ? next.tier.min - 100 : tier.min;
  return Math.min(1, Math.max(0, (rating - floor) / (next.tier.min - floor)));
}
