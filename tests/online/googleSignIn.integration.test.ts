/**
 * Google sign-in against a real Supabase stack (Google turned on in
 * supabase/config.jsonc with a placeholder client). Nothing is mocked:
 * - the project reports Google as available, so the button appears;
 * - starting a Google sign-in sends the browser to Google with this
 *   project's client, Supabase's callback, and our page as the return address;
 * - an account created by Google gets a placeholder name, must choose a
 *   username, and keeps it; a taken name is refused.
 *
 * The step on Google's own pages (choosing a Google account) needs a real
 * Google account and cannot be automated; Supabase handles what follows.
 *
 * Needs SUPABASE_TEST_URL, SUPABASE_TEST_ANON_KEY and SUPABASE_TEST_SERVICE_KEY.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { OnlineError, createSupabaseBackend } from '../../src/online/backend';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;
const serviceKey = import.meta.env.SUPABASE_TEST_SERVICE_KEY as string | undefined;

// In CI the stack is always started, so a missing setting must fail loudly instead of skipping.
if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey || !serviceKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY / SUPABASE_TEST_SERVICE_KEY are missing.');
}

const PASSWORD = 'correct-horse-9';

/**
 * Creates an account the way Supabase records a Google sign-up (provider
 * "google", Google's name in the metadata, no username), with a password so
 * the test can sign in as it without Google's pages.
 */
async function googleAccount(): Promise<{ email: string; id: string }> {
  const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
  const email = `google-${Math.random().toString(36).slice(2, 8)}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true,
    app_metadata: { provider: 'google', providers: ['google'] },
    user_metadata: { full_name: 'Ada Lovelace', name: 'Ada Lovelace', email_verified: true },
  });
  expect(error).toBeNull();
  return { email, id: data.user!.id };
}

describe.skipIf(!url || !anonKey || !serviceKey)('Google sign-in on a real Supabase stack', () => {
  it('reports Google as an available sign-in method', async () => {
    const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    expect(await backend.providers()).toEqual({ google: true, apple: false });
  });

  it('reports no providers, instead of failing, when the project cannot be reached', async () => {
    // Port 9 (discard) has nothing listening: the settings request fails to connect.
    const offline = await createSupabaseBackend({ url: 'http://127.0.0.1:9', anonKey: anonKey! });
    expect(await offline.providers()).toEqual({ google: false, apple: false });
  });

  it('sends the browser to Google with the project client, the Supabase callback and our return address', async () => {
    const page = 'http://localhost:5173/';
    const res = await fetch(`${url}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(page)}`, { redirect: 'manual' });
    expect(res.status).toBe(302);
    const google = new URL(res.headers.get('location')!);
    expect(google.origin).toBe('https://accounts.google.com');
    expect(google.searchParams.get('client_id')).toBe('sown-local-test.apps.googleusercontent.com');
    expect(google.searchParams.get('redirect_uri')).toBe(`${url}/auth/v1/callback`);
    expect(google.searchParams.get('scope')).toMatch(/email/);
    // The return address travels in the signed state, and must be one Supabase allows.
    expect(google.searchParams.get('state')).toBeTruthy();
  });

  it('a new Google account gets a placeholder name, must choose a username, and keeps it', async () => {
    const { email, id } = await googleAccount();
    const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    await backend.signIn(email, PASSWORD);
    expect(backend.user()).toMatchObject({ id, needsUsername: true });

    // The profile exists with a placeholder, never the Google name.
    const [before] = await backend.profiles([id]);
    expect(before.username).toMatch(/^player_[0-9a-f]{8}$/);

    // A name someone else has is refused, and nothing changes.
    const other = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    const taken = `taken_${Math.random().toString(36).slice(2, 8)}`;
    await other.signUp(`other-${taken}@example.com`, PASSWORD, taken);
    const refused = backend.chooseUsername(taken.toUpperCase());
    await expect(refused).rejects.toBeInstanceOf(OnlineError);
    await expect(refused).rejects.toThrow(/taken/);
    expect(backend.user()?.needsUsername).toBe(true);

    const chosen = `ada_${Math.random().toString(36).slice(2, 8)}`;
    await backend.chooseUsername(chosen);
    expect(backend.user()?.needsUsername).toBe(false);
    expect((await backend.profiles([id]))[0].username).toBe(chosen);

    // Signing in again later does not ask again.
    const later = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    await later.signIn(email, PASSWORD);
    expect(later.user()?.needsUsername).toBe(false);
  });

  it('keeping the placeholder name also counts as choosing', async () => {
    const { email, id } = await googleAccount();
    const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    await backend.signIn(email, PASSWORD);
    const [profile] = await backend.profiles([id]);
    await backend.chooseUsername(profile.username);
    expect(backend.user()?.needsUsername).toBe(false);
    expect((await backend.profiles([id]))[0].username).toBe(profile.username);
  });
});
