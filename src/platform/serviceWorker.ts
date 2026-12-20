/**
 * Registers the website's service worker (src/platform/sw.js), which makes the
 * installed web app open offline. Skipped inside the mobile app (its files
 * are already on the phone) and in development (Vite serves changing files).
 */
import { isNativeApp } from './app';

/** Registers sw.js next to the page, once the page has loaded. Failures are harmless and ignored. */
export function registerServiceWorker(): void {
  if (import.meta.env.DEV || isNativeApp() || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* the game works without it */ });
  }, { once: true });
}
