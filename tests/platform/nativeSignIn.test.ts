/**
 * The nonce handling for native sign-in: Supabase receives the raw nonce and
 * checks it against the SHA-256 hex digest that Google or Apple put in the token.
 */
import { describe, expect, it } from 'vitest';
import { isCancellation, makeNonce, sha256Hex } from '../../src/online/nativeSignIn';

describe('native sign-in nonce', () => {
  it('makes a fresh 64-character hex nonce each time', () => {
    const a = makeNonce();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(makeNonce()).not.toBe(a);
  });

  it('hashes to the lowercase SHA-256 hex digest Supabase compares against', async () => {
    const nonce = makeNonce();
    // SHA-256 of "abc" from FIPS 180-2.
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex(nonce)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('isCancellation', () => {
  it('recognises the ways the sheet reports being closed', () => {
    expect(isCancellation(new Error('The user canceled the sign-in flow.'))).toBe(true);
    expect(isCancellation(new Error('com.apple.AuthenticationServices.AuthorizationError error 1001'))).toBe(true);
    expect(isCancellation('USER_CANCELLED')).toBe(true);
  });

  it('does not hide real failures', () => {
    expect(isCancellation(new Error('Developer console is not set up correctly.'))).toBe(false);
  });
});
