/**
 * Links in Supabase Auth emails (password reset, confirm your email) send the
 * player back to this page with the result in the address: on success the
 * fragment carries a session (`#access_token=…&type=recovery`), on failure it
 * carries an error (`#error=access_denied&error_code=otp_expired&…`).
 *
 * This module reads that result without loading supabase-js, so the page can
 * open online play straight away when a player arrives from an email, and so
 * a failed link can be explained in plain words. supabase-js itself turns a
 * successful link into a session.
 */
import { isNativeApp, shareableBase } from '../platform/app';

/** What an auth email link brought back. */
export type AuthRedirect =
  /** A password reset link worked: the player is signed in and must choose a new password. */
  | { kind: 'recovery' }
  /** Another link worked (e.g. confirming a new account): the player is signed in. */
  | { kind: 'signin' }
  /** The link failed; `message` is fit to show the player. */
  | { kind: 'error'; code: string; message: string };

/** Friendly wording for the error codes an expired or reused link comes back with. */
const LINK_ERRORS: Record<string, string> = {
  otp_expired: 'That email link has expired or was already used. Please ask for a new one.',
  access_denied: 'That email link is no longer valid. Please ask for a new one.',
};

/**
 * Reads the auth result from a page address (`location.href`), or returns
 * null when the address holds none. Errors may come in the fragment or the
 * query string, so both are read; the fragment wins.
 */
export function readAuthRedirect(href: string): AuthRedirect | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const query = url.searchParams;
  /** Reads `name` from the fragment, else the query string. */
  const param = (name: string): string | null => hash.get(name) ?? query.get(name);

  const code = param('error_code') ?? param('error');
  if (code) {
    const description = param('error_description');
    return { kind: 'error', code, message: LINK_ERRORS[code] ?? (description || 'That email link did not work. Please try again.') };
  }
  if (!hash.get('access_token')) return null;
  return hash.get('type') === 'recovery' ? { kind: 'recovery' } : { kind: 'signin' };
}

/**
 * The address auth emails should send the player back to: this page, without
 * any query string or fragment (an invite code or an old token must not be
 * carried into the email). In the mobile app (`native`) it is the public
 * website instead, since the app's own address only exists on the device:
 * the player finishes a reset or confirmation there, then signs in to the
 * app as usual. It must be listed under Redirect URLs in Supabase.
 */
export function authReturnUrl(href: string, native = isNativeApp()): string {
  return shareableBase(href, native);
}

/** The address with the auth fragment and error parameters removed, for `history.replaceState`. */
export function withoutAuthParams(href: string): string {
  const url = new URL(href);
  url.hash = '';
  for (const name of ['error', 'error_code', 'error_description']) url.searchParams.delete(name);
  return url.toString();
}
