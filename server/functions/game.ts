/**
 * Entry point of the `game` Supabase Edge Function (Deno).
 *
 * `npm run build:functions` bundles this file, the rules engine and
 * supabase-js into supabase/functions/game/index.js, which is what Supabase
 * deploys. Keep logic out of here: it only wires real dependencies into the
 * runtime-neutral handler.
 */
import { createClient } from '@supabase/supabase-js';
import type { AppDatabase } from '../../src/shared/database';
import { handleRequest } from '../game/handler';
import { supabaseRateLimiter } from '../game/supabaseRateLimiter';
import { supabaseQueue } from '../game/supabaseQueue';
import { supabaseStore } from '../game/supabaseStore';

/** The small part of the Deno global this file uses. */
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

/** Reads a required environment variable (Supabase provides these automatically). */
function env(...names: string[]): string {
  for (const name of names) {
    const value = Deno.env.get(name);
    if (value) return value;
  }
  throw new Error(`Missing environment variable ${names.join(' or ')}`);
}

const db = createClient<AppDatabase>(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const deps = {
  store: supabaseStore(db),
  queue: supabaseQueue(db),
  rateLimiter: supabaseRateLimiter(db),
  /** Resolves a session token to its account id through Supabase Auth. */
  async authenticate(token: string): Promise<string | null> {
    const { data, error } = await db.auth.getUser(token);
    return error || !data.user ? null : data.user.id;
  },
};

Deno.serve((req) => handleRequest(req, deps));
