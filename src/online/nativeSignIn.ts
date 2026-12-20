/**
 * Native Google and Apple sign-in for the mobile app.
 *
 * On the website, "Continue with Google" leaves the page for Google and
 * comes back signed in (an OAuth redirect). Inside the app there is no page
 * to come back to, so the app asks the phone's own sign-in sheet instead
 * (Google Credential Manager on Android, Google Sign-In and Sign in with
 * Apple on iOS) through the @capgo/capacitor-social-login plugin. The sheet
 * returns an ID token, which Supabase checks and exchanges for a session
 * (`signInWithIdToken`), so the account is the same one the website uses.
 *
 * Replay protection: a fresh random nonce goes with each attempt. Google and
 * Apple receive its SHA-256 hash and copy it into the token; Supabase gets
 * the raw value and checks that it hashes to what the token says.
 *
 * The plugin is loaded with a dynamic import, so the website never downloads it.
 */
import { APP_ID } from '../platform/app';
import type { GoogleClientIds } from './config';

/** The sign-in providers the phone can offer natively. */
export type NativeProvider = 'google' | 'apple';

/** What a successful native sign-in hands to Supabase. */
export interface NativeIdToken {
  provider: NativeProvider;
  /** The provider's signed ID token (a JWT). */
  token: string;
  /** The raw nonce whose SHA-256 hash is inside the token. */
  nonce: string;
}

/** Thrown when the player closes the sign-in sheet; not worth an error message. */
export class SignInCancelled extends Error {
  /** Creates the error. */
  constructor() {
    super('Sign-in was cancelled.');
    this.name = 'SignInCancelled';
  }
}

/** Makes a random nonce: 32 random bytes as 64 hex characters. */
export function makeNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The SHA-256 hash of `text` as lowercase hex, the form Google and Apple expect for a nonce. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * True when an error from the plugin means the player dismissed the sheet.
 * The plugin reports this with different wording per platform and provider.
 */
export function isCancellation(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /cancel|canceled|cancelled|1001|dismiss/i.test(message);
}

/** Loads the plugin and initialises it once with this build's client IDs. */
let ready: Promise<typeof import('@capgo/capacitor-social-login').SocialLogin> | null = null;

/** Returns the initialised plugin (loads and configures it on first use). */
function plugin(ids: GoogleClientIds): Promise<typeof import('@capgo/capacitor-social-login').SocialLogin> {
  ready ??= import('@capgo/capacitor-social-login').then(async ({ SocialLogin }) => {
    await SocialLogin.initialize({
      ...(ids.web ? {
        google: {
          webClientId: ids.web,
          iOSClientId: ids.ios ?? undefined,
          iOSServerClientId: ids.web,
          mode: 'online' as const,
        },
      } : {}),
      // Apple's client ID is only used by the plugin to know the provider is on; iOS signs in at OS level.
      apple: { clientId: APP_ID },
    });
    return SocialLogin;
  }).catch((err: unknown) => {
    ready = null; // let the next tap try again
    throw err;
  });
  return ready;
}

/**
 * Opens the phone's sign-in sheet for `provider` and resolves to the ID token
 * for Supabase. Rejects with SignInCancelled when the player closes the sheet.
 */
export async function nativeIdToken(provider: NativeProvider, ids: GoogleClientIds): Promise<NativeIdToken> {
  const nonce = makeNonce();
  const hashed = await sha256Hex(nonce);
  const social = await plugin(ids);
  try {
    if (provider === 'google') {
      const { result } = await social.login({ provider: 'google', options: { nonce: hashed } });
      const token = result.responseType === 'online' ? result.idToken : null;
      if (!token) throw new Error('Google did not return an ID token.');
      return { provider, token, nonce };
    }
    const { result } = await social.login({ provider: 'apple', options: { nonce: hashed, scopes: ['email', 'name'] } });
    if (!result.idToken) throw new Error('Apple did not return an ID token.');
    return { provider, token: result.idToken, nonce };
  } catch (err) {
    if (isCancellation(err)) throw new SignInCancelled();
    throw err;
  }
}

/** Signs the phone's provider session out too, so the next sign-in can pick another account. Best effort. */
export async function nativeSignOut(provider: NativeProvider, ids: GoogleClientIds): Promise<void> {
  try {
    const social = await plugin(ids);
    await social.logout({ provider });
  } catch {
    // Nothing was signed in natively, or the plugin is unavailable: nothing to undo.
  }
}
