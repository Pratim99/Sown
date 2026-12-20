/**
 * RateLimiter backed by the database: the `hit_rate_limit` SQL function
 * (supabase/migrations) counts hits in one row per account and bucket, with
 * a single atomic upsert, so every copy of the server function sees the same
 * counts. Uses a service-role client, so it must only run on the server.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppDatabase } from '../../src/shared/database';
import type { RateLimiter } from './rateLimit';

/** Creates a RateLimiter that counts through `db` (a service-role client). */
export function supabaseRateLimiter(db: SupabaseClient<AppDatabase>): RateLimiter {
  return {
    /** Records one hit and reports whether it is within the limit. */
    async hit(userId, bucket, rule) {
      const { data, error } = await db.rpc('hit_rate_limit', {
        p_user: userId, p_bucket: bucket, p_limit: rule.limit, p_window_seconds: rule.windowSeconds,
      });
      if (error) throw new Error(`database: ${error.message}`);
      return data === true;
    },
  };
}
