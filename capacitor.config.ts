import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor turns the built web game (`dist/`) into the iOS and Android apps.
 * The native projects live in `ios/` and `android/`; `npm run app:sync`
 * rebuilds the web game and copies it into both. See MOBILE.md.
 *
 * - `appId` is the store identity (bundle ID / application ID). It can be
 *   changed freely until the first upload to a store, and never after.
 * - `server.hostname` makes the app's pages load from "wellssown.com" inside
 *   the app (https://wellssown.com on Android, capacitor://wellssown.com on
 *   iOS). The files still come from the app itself, never the network; the
 *   name only matters to services that check where a page comes from, such
 *   as Cloudflare Turnstile on the email sign-in form.
 * - Only the Google and Apple sign-in SDKs are bundled.
 */
const config: CapacitorConfig = {
  appId: 'com.wellssown.sown',
  appName: 'Sown',
  webDir: 'dist',
  server: {
    hostname: 'wellssown.com',
    androidScheme: 'https',
  },
  backgroundColor: '#0b0a09',
  ios: {
    // The page draws under the notch itself (viewport-fit=cover + safe-area padding).
    contentInset: 'never',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 600,
      backgroundColor: '#0b0a09',
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0b0a09',
      overlaysWebView: false,
    },
    SocialLogin: {
      providers: { google: true, apple: true, facebook: false, twitter: false },
      logLevel: 1,
    },
  },
};

export default config;
