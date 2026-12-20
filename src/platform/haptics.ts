/**
 * A light tap felt each time a bead lands in a cup, so sowing feels like
 * dropping real beads one by one.
 *
 * - In the iOS and Android app: the phone's haptic engine (@capacitor/haptics,
 *   loaded only inside the app, on the first tap).
 * - In a browser that can vibrate (Chrome on Android): a very short vibration.
 * - Anywhere else (desktop, Safari on iPhone): nothing.
 *
 * The phone's own settings still apply (silent mode, "System Haptics" off).
 * Every call is fire-and-forget and never throws.
 */
import { isNativeApp } from './app';

/** Length of the browser vibration, in milliseconds: just long enough to feel. */
const WEB_TAP_MS = 8;

/** The Capacitor Haptics plugin, once loaded (null until the first tap in the app). */
let native: Promise<typeof import('@capacitor/haptics') | null> | null = null;

/** Loads the haptics plugin on first use; resolves to null if it is unavailable. */
function loadNative(): Promise<typeof import('@capacitor/haptics') | null> {
  native ??= import('@capacitor/haptics').catch(() => null);
  return native;
}

/** Plays the "bead landed" tap where the device supports it. */
export function beadTap(): void {
  if (isNativeApp()) {
    void loadNative().then((mod) => mod?.Haptics.impact({ style: mod.ImpactStyle.Light })).catch(() => { /* no haptic engine */ });
    return;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(WEB_TAP_MS);
    } catch {
      // Some browsers refuse before the first touch; the next tap tries again.
    }
  }
}
