/**
 * Where the game is running: a web browser (wellssown.com or a local dev
 * server) or the iOS / Android app built with Capacitor (see
 * capacitor.config.ts and MOBILE.md).
 *
 * The app loads the same pages from its own files, so the few things that
 * depend on the page's address must use the public website instead: links
 * that leave the device (invite links, the return address of account emails)
 * have to open https://wellssown.com, not the app's private address.
 *
 * This module only reads `window.Capacitor`, which the native shell injects
 * before any page script runs, so the website never loads Capacitor's code.
 */

/** The public website. Links meant for other people or for email always point here from the app. */
export const PUBLIC_SITE_URL = 'https://wellssown.com/';

/**
 * The app's store identity (iOS bundle ID, Android application ID). Must
 * match `appId` in capacitor.config.ts and the native projects (checked by
 * tests/platform/app.test.ts). Sign in with Apple names the app by it.
 */
export const APP_ID = 'com.wellssown.sown';

/** The platforms the game runs on. */
export type Platform = 'web' | 'ios' | 'android';

/** The part of Capacitor's injected global this module reads. */
interface CapacitorGlobal {
  getPlatform?: () => string;
  isNativePlatform?: () => boolean;
}

/** Returns the platform for a Capacitor global (or its absence); exported for tests. */
export function platformOf(cap: CapacitorGlobal | undefined): Platform {
  if (!cap?.isNativePlatform?.()) return 'web';
  const name = cap.getPlatform?.();
  return name === 'ios' || name === 'android' ? name : 'web';
}

/** The platform this page is running on. */
export function currentPlatform(): Platform {
  const cap = typeof window === 'undefined' ? undefined : (window as { Capacitor?: CapacitorGlobal }).Capacitor;
  return platformOf(cap);
}

/** True inside the iOS or Android app. */
export function isNativeApp(): boolean {
  return currentPlatform() !== 'web';
}

/**
 * The address to give out for this page: on the web, the page itself
 * (origin and path only, so it also works on a preview or local server);
 * in the app, the public website. Query and fragment are always dropped.
 */
export function shareableBase(href: string, native = isNativeApp()): string {
  if (native) return PUBLIC_SITE_URL;
  const url = new URL(href);
  return `${url.origin}${url.pathname}`;
}
