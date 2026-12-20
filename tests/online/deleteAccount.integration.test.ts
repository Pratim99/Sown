/**
 * Account deletion against a real Supabase stack. Nothing is mocked:
 * - a signed-in player deletes their account, which signs them out, removes
 *   the profile, and makes the old password stop working;
 * - a game they played against someone else stays in the opponent's history
 *   with an empty seat;
 * - a visitor who is not signed in cannot call the function at all.
 *
 * Needs SUPABASE_TEST_URL, SUPABASE_TEST_ANON_KEY and SUPABASE_TEST_SERVICE_KEY.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { createSupabaseBackend } from '../../src/online/backend';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;
const serviceKey = import.meta.env.SUPABASE_TEST_SERVICE_KEY as string | undefined;

// In CI the stack is always started, so a missing setting must fail loudly instead of skipping.
if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey || !serviceKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY / SUPABASE_TEST_SERVICE_KEY are missing.');
}

const PASSWORD = 'correct-horse-9';

/** Creates a confirmed email account through the admin API and returns its email and id. */
async function account(tag: string): Promise<{ email: string; id: string }> {
  const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
  const email = `${tag}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true, user_metadata: { username: `${tag}_${Math.random().toString(36).slice(2, 8)}` },
  });
  expect(error).toBeNull();
  return { email, id: data.user!.id };
}

describe.skipIf(!url || !anonKey || !serviceKey)('Account deletion on a real Supabase stack', () => {
  it('deletes the signed-in account, signs out, and the password stops working', async () => {
    const me = await account('leaver');
    const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    await backend.signIn(me.email, PASSWORD);
    expect(backend.user()?.id).toBe(me.id);
    expect(await backend.profiles([me.id])).toHaveLength(1);

    await backend.deleteAccount();
    expect(backend.user()).toBeNull();
    expect(await backend.profiles([me.id])).toHaveLength(0);
    await expect(backend.signIn(me.email, PASSWORD)).rejects.toThrow();
  });

  it("keeps a game in the opponent's history with an empty seat", async () => {
    const host = await account('host');
    const leaver = await account('guest');
    const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const { data: game, error } = await admin.from('games')
      .insert({ status: 'finished', dark: host.id, light: leaver.id, created_by: host.id })
      .select('id').single();
    expect(error).toBeNull();

    const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    await backend.signIn(leaver.email, PASSWORD);
    await backend.deleteAccount();

    const { data: after } = await admin.from('games').select('dark, light').eq('id', game!.id).single();
    expect(after).toEqual({ dark: host.id, light: null });
  });

  it('refuses a visitor who is not signed in', async () => {
    const anon = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const { error } = await anon.rpc('delete_my_account');
    expect(error).not.toBeNull();
  });
});
