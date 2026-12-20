/**
 * Security regressions found in the audit of 2026-12-15, run against a real
 * Supabase stack (same setup as supabase.integration.test.ts):
 * - invite codes are private to the players seated in a game;
 * - a game whose opponent deleted their account can still be finished;
 * - a malformed game id is "not found", not a server error.
 *
 * Needs SUPABASE_TEST_URL and SUPABASE_TEST_ANON_KEY, plus
 * SUPABASE_TEST_SERVICE_KEY (the stack's secret / service-role key) to delete
 * an account the way the dashboard does.
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';
import { OnlineError, createSupabaseBackend, type OnlineBackend } from '../../src/online/backend';
import type { OnlineGame } from '../../src/shared/protocol';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;
const serviceKey = import.meta.env.SUPABASE_TEST_SERVICE_KEY as string | undefined;

// In CI the stack is always started, so a missing setting must fail loudly instead of skipping.
if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey || !serviceKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY / SUPABASE_TEST_SERVICE_KEY are missing.');
}

/** Creates a backend signed in as a brand-new account. */
async function newPlayer(name: string): Promise<OnlineBackend> {
  const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
  const tag = Math.random().toString(36).slice(2, 8);
  expect(await backend.signUp(`${name}-${tag}@example.com`, 'correct-horse-9', `${name}_${tag}`)).toBe(false);
  return backend;
}

/** A raw supabase-js client signed in as a brand-new account (what a script would use). */
async function newRawClient(name: string) {
  const client = createClient(url!, anonKey!, { auth: { persistSession: false } });
  const tag = Math.random().toString(36).slice(2, 8);
  const { error } = await client.auth.signUp({
    email: `${name}-${tag}@example.com`, password: 'correct-horse-9', options: { data: { username: `${name}_${tag}` } },
  });
  expect(error).toBeNull();
  return client;
}

/** Waits until `seen` holds a game matching `predicate`, or fails after `ms`. */
async function waitFor(seen: Record<string, unknown>[], predicate: (g: Record<string, unknown>) => boolean, ms = 5000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const hit = seen.find(predicate);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out waiting for a live update');
}

describe.skipIf(!url || !anonKey || !serviceKey)('online play security', () => {
  const cleanup: (() => unknown)[] = [];
  afterAll(async () => {
    for (const c of cleanup) await c();
  });

  it('keeps invite codes away from everyone but the seated players', async () => {
    const alice = await newPlayer('alice');
    const created = await alice.send({ action: 'create', side: 0 });
    expect(created.code).toMatch(/^[A-Z2-9]{6}$/);

    // Signed out: the waiting game is visible, its code is not.
    const anon = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const anonRead = await anon.from('games').select('code').eq('id', created.id);
    expect(anonRead.error?.message).toMatch(/permission denied/);
    const anonRow = await anon.from('games').select('id, status').eq('id', created.id).single();
    expect(anonRow.data).toEqual({ id: created.id, status: 'waiting' });

    // A signed-in stranger cannot read it, ask for it, or hear it on the live channel.
    const mallory = await newRawClient('mallory');
    cleanup.push(() => mallory.removeAllChannels());
    expect((await mallory.from('games').select('*').eq('status', 'waiting')).error?.message).toMatch(/permission denied/);
    expect((await mallory.from('games').select('code').eq('id', created.id)).error?.message).toMatch(/permission denied/);
    expect((await mallory.rpc('invite_code', { p_game: created.id })).data).toBeNull();

    const heard: Record<string, unknown>[] = [];
    const { data: session } = await mallory.auth.getSession();
    await mallory.realtime.setAuth(session.session!.access_token);
    await new Promise<void>((resolve) => {
      mallory.channel(`game:${created.id}`, { config: { private: true } })
        .on('broadcast', { event: 'game' }, ({ payload }) => heard.push(payload))
        .subscribe((status) => { if (status === 'SUBSCRIBED') resolve(); });
    });
    const bob = await newPlayer('bob');
    await bob.send({ action: 'join', code: created.code });
    const update = await waitFor(heard, (g) => g.status === 'active');
    expect(update.id).toBe(created.id);
    expect(update).not.toHaveProperty('code');

    // The seated creator still gets the code back after a reload (table reads carry none).
    const carol = await newPlayer('carol');
    const waiting = await carol.send({ action: 'create', side: 1 });
    expect((await carol.getGame(waiting.id))!.code).toBe(waiting.code);
    expect((await carol.myOpenGames(10)).map((g) => g.code)).toEqual([waiting.code]);
  }, 30_000);

  it('finishes a game whose opponent deleted their account, without rating it', async () => {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');
    const created = await alice.send({ action: 'create', side: 0 });
    await bob.send({ action: 'join', code: created.code });

    const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    expect((await admin.auth.admin.deleteUser(bob.user()!.id)).error).toBeNull();

    const ended: OnlineGame = await alice.send({ action: 'resign', gameId: created.id });
    expect(ended).toMatchObject({ status: 'finished', light: null, result: { winner: 1, reason: 'resign' }, rating_delta: null });
    const [me] = await alice.profiles([alice.user()!.id]);
    expect(me).toMatchObject({ rating: 1200, games_played: 0 });
  }, 30_000);

  it('answers a malformed game id with not_found', async () => {
    const alice = await newPlayer('alice');
    await expect(alice.send({ action: 'resign', gameId: 'not-a-game-id' }))
      .rejects.toSatisfy((e: unknown) => e instanceof OnlineError && e.code === 'not_found');
  }, 30_000);
});
