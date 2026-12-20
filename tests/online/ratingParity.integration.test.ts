/**
 * The rating rules exist twice: in TypeScript (src/online/rating.ts, which the
 * game shows to players) and in SQL (rate_match and rating_k, which actually
 * change ratings). This test rates a grid of cases through the real database
 * and checks every result against ratingChange, so a change to the K-factors,
 * the provisional threshold, the floor or the rounding in only one of the two
 * places fails here.
 *
 * Needs SUPABASE_TEST_URL and SUPABASE_TEST_SERVICE_KEY.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { PROVISIONAL_MATCHES, RATING_FLOOR, ratingChange } from '../../src/online/rating';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const serviceKey = import.meta.env.SUPABASE_TEST_SERVICE_KEY as string | undefined;

// In CI the stack is always started, so a missing setting must fail loudly instead of skipping.
if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !serviceKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_SERVICE_KEY are missing.');
}

/** One rating case: both players' rating and rated matches, and A's match score. */
interface Case {
  a: [rating: number, matches: number];
  b: [rating: number, matches: number];
  score: number;
}

const P = PROVISIONAL_MATCHES;
const CASES: Case[] = [
  // Even players, every kind of result, both K-factors.
  { a: [1200, 0], b: [1200, 0], score: 1 },
  { a: [1200, 30], b: [1200, 30], score: 0.5 },
  { a: [1200, 30], b: [1200, 30], score: 0.6 },
  // Either side of the provisional threshold.
  { a: [1300, P - 1], b: [1300, P], score: 0.75 },
  { a: [1300, P], b: [1300, P - 1], score: 0.25 },
  // A big favourite who only edges it loses rating.
  { a: [1720, 40], b: [990, 2], score: 0.6 },
  { a: [990, 2], b: [1720, 40], score: 0 },
  // Close to the floor: a sweep stops at it.
  { a: [RATING_FLOOR + 5, 3], b: [RATING_FLOOR + 5, 3], score: 0 },
  { a: [RATING_FLOOR, 20], b: [1400, 20], score: 0 },
  // Scores that land on a half point before rounding.
  { a: [1200, 30], b: [1200, 30], score: 0.525 },
  { a: [1200, 30], b: [1200, 30], score: 0.475 },
];

/** Creates a confirmed account through the admin API and returns its id (a profile row comes with it). */
async function newAccount(admin: SupabaseClient, tag: string): Promise<string> {
  const name = `${tag}_${Math.random().toString(36).slice(2, 8)}`;
  const { data, error } = await admin.auth.admin.createUser({
    email: `${name}@example.com`, password: 'correct-horse-9', email_confirm: true, user_metadata: { username: name },
  });
  expect(error).toBeNull();
  return data.user!.id;
}

/** Sets a player's rating and rated-match count directly. */
async function setRating(admin: SupabaseClient, id: string, [rating, matches]: [number, number]): Promise<void> {
  expect((await admin.from('profiles').update({ rating, games_played: matches }).eq('id', id)).error).toBeNull();
}

describe.skipIf(!url || !serviceKey)('Rating rules: database and TypeScript agree', () => {
  it('rate_match gives the same changes as ratingChange for every case', async () => {
    const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const a = await newAccount(admin, 'parity_a');
    const b = await newAccount(admin, 'parity_b');

    const mismatches: string[] = [];
    for (const c of CASES) {
      await setRating(admin, a, c.a);
      await setRating(admin, b, c.b);
      // A finished match row is all rate_match needs to know who played.
      const { data: match, error } = await admin.from('matches')
        .insert({ status: 'finished', player_a: a, player_b: b, a_first_side: 0 })
        .select('id').single();
      expect(error).toBeNull();

      const { data: deltas, error: rateError } = await admin.rpc('rate_match', { p_match: match!.id, p_score: c.score });
      expect(rateError).toBeNull();
      const expected = [ratingChange(c.a[0], c.a[1], c.b[0], c.score), ratingChange(c.b[0], c.b[1], c.a[0], 1 - c.score)];
      if (JSON.stringify(deltas) !== JSON.stringify(expected)) {
        mismatches.push(`${JSON.stringify(c)}: database ${JSON.stringify(deltas)}, TypeScript ${JSON.stringify(expected)}`);
      }
    }
    expect(mismatches).toEqual([]);
  }, 60_000);
});
