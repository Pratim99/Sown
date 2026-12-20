/**
 * Per-account rate limits for the `game` server function.
 *
 * Every request is counted against a general budget, and the two actions
 * that cost the most or could be abused (creating games, guessing invite
 * codes) also count against their own smaller budgets. The counters live in
 * the database (see supabaseRateLimiter.ts), because the server function runs
 * as many short-lived copies that share no memory; a limit kept in one copy's
 * memory would be easy to get around.
 *
 * The limits are generous for a person playing at full speed (a turn is two
 * requests) and only stop scripts that hammer the server.
 */
import type { GameRequest } from '../../src/online/protocol';

/** A counter that limits how often one account may do one kind of thing. */
export type RateBucket = 'request' | 'create' | 'join' | 'seek';

/** At most `limit` hits per `windowSeconds`, counted in fixed windows. */
export interface RateRule {
  limit: number;
  windowSeconds: number;
}

/** The limits in force, per account. */
export const RATE_LIMITS: Record<RateBucket, RateRule> = {
  /** Any request: two per second on average over a minute. */
  request: { limit: 120, windowSeconds: 60 },
  /** New games: 20 every 10 minutes. */
  create: { limit: 20, windowSeconds: 600 },
  /** Join attempts (each one tries an invite code): 30 every 10 minutes. */
  join: { limit: 30, windowSeconds: 600 },
  /**
   * Matchmaking (looking for an opponent, or stopping): 30 a minute. A
   * waiting browser checks in every 5 seconds (12 a minute), so this leaves
   * room for cancelling and searching again, but not for flooding the queue.
   */
  seek: { limit: 30, windowSeconds: 60 },
};

/** Counts hits per account and bucket. */
export interface RateLimiter {
  /**
   * Records one hit for `userId` in `bucket` and returns true if it is still
   * within `rule`, false if the account is over the limit for this window.
   */
  hit(userId: string, bucket: RateBucket, rule: RateRule): Promise<boolean>;
}

/** The buckets a request counts against, general budget first. */
export function bucketsFor(req: GameRequest | null): RateBucket[] {
  if (req?.action === 'create' || req?.action === 'rematch') return ['request', 'create'];
  if (req?.action === 'join') return ['request', 'join'];
  if (req?.action === 'seek' || req?.action === 'unseek') return ['request', 'seek'];
  return ['request'];
}

/**
 * Counts the request against each of its buckets in order and returns the
 * first bucket that is over its limit, or null if the request may go ahead.
 * Stops at the first refusal, so a refused request does not also use up the
 * smaller budgets.
 */
export async function checkRateLimits(
  limiter: RateLimiter, userId: string, req: GameRequest | null, limits: Record<RateBucket, RateRule> = RATE_LIMITS,
): Promise<RateBucket | null> {
  for (const bucket of bucketsFor(req)) {
    if (!(await limiter.hit(userId, bucket, limits[bucket]))) return bucket;
  }
  return null;
}
