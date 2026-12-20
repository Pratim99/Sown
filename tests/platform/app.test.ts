/**
 * Platform detection and the addresses the game gives out: on the website
 * they follow the page, in the mobile app they always point at the public
 * website (the app's own address only exists on the phone). Also checks that
 * the app's store identity is the same everywhere it is written.
 */
import { describe, expect, it } from 'vitest';
import { authReturnUrl } from '../../src/online/authRedirect';
import { offeredProviders } from '../../src/online/backend';
import { APP_ID, PUBLIC_SITE_URL, platformOf, shareableBase } from '../../src/platform/app';

describe('platformOf', () => {
  it('is web without Capacitor, or when Capacitor says the page is not native', () => {
    expect(platformOf(undefined)).toBe('web');
    expect(platformOf({ isNativePlatform: () => false, getPlatform: () => 'web' })).toBe('web');
  });

  it('names the phone platform inside the app', () => {
    expect(platformOf({ isNativePlatform: () => true, getPlatform: () => 'ios' })).toBe('ios');
    expect(platformOf({ isNativePlatform: () => true, getPlatform: () => 'android' })).toBe('android');
  });
});

describe('shareableBase and authReturnUrl', () => {
  it('use the page itself on the website, without query or fragment', () => {
    expect(shareableBase('https://wellssown.com/?game=ABC234#x', false)).toBe('https://wellssown.com/');
    expect(authReturnUrl('http://localhost:5173/index.html?a=1', false)).toBe('http://localhost:5173/index.html');
  });

  it('use the public website inside the app', () => {
    expect(shareableBase('capacitor://wellssown.com/index.html', true)).toBe(PUBLIC_SITE_URL);
    expect(authReturnUrl('https://wellssown.com/index.html?game=X', true)).toBe(PUBLIC_SITE_URL);
  });
});

describe('offeredProviders', () => {
  const both = { external: { google: true, apple: true } };
  const ids = { googleClientIds: { web: 'web-id', ios: 'ios-id' } };

  it('offers what the project has on, on the website', () => {
    expect(offeredProviders(both, 'web', {})).toEqual({ google: true, apple: true });
    expect(offeredProviders({ external: { google: false, apple: true } }, 'web', {})).toEqual({ google: false, apple: true });
  });

  it('needs both Google client IDs for Google on iOS; Apple is native', () => {
    expect(offeredProviders(both, 'ios', ids)).toEqual({ google: true, apple: true });
    expect(offeredProviders(both, 'ios', { googleClientIds: { web: 'web-id', ios: null } })).toEqual({ google: false, apple: true });
  });

  it('needs the web client ID for Google on Android, and never offers Apple there', () => {
    expect(offeredProviders(both, 'android', { googleClientIds: { web: 'web-id', ios: null } })).toEqual({ google: true, apple: false });
    expect(offeredProviders(both, 'android', {})).toEqual({ google: false, apple: false });
  });

  it('offers nothing the project has not turned on', () => {
    expect(offeredProviders({}, 'ios', ids)).toEqual({ google: false, apple: false });
  });
});

describe('APP_ID', () => {
  // The store identity is written in several files that tools generate or
  // read separately; it can never change after the first store upload, so
  // they must all agree before then.
  it('matches capacitor.config.ts and both native projects', async () => {
    const { default: capacitor } = await import('../../capacitor.config');
    const gradle = (await import('../../android/app/build.gradle?raw')).default;
    const xcode = (await import('../../ios/App/App.xcodeproj/project.pbxproj?raw')).default;
    expect(capacitor.appId).toBe(APP_ID);
    expect(gradle).toContain(`applicationId "${APP_ID}"`);
    const bundleIds = [...xcode.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g)].map((m) => m[1]);
    expect(bundleIds.length).toBeGreaterThan(0);
    expect(new Set(bundleIds)).toEqual(new Set([APP_ID]));
  });
});
