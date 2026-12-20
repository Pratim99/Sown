/**
 * Build-time settings for online play. Vite reads them from the environment
 * (a local .env file, or repository variables in the GitHub deploy workflow):
 *
 *   VITE_SUPABASE_URL       e.g. https://abcdefgh.supabase.co
 *   VITE_SUPABASE_ANON_KEY  the project's public "anon" / "publishable" key
 *   VITE_TURNSTILE_SITE_KEY optional: Cloudflare Turnstile site key. When set,
 *                           the sign-in form shows the "are you human?" check
 *                           and Supabase Auth must have Turnstile turned on
 *                           with the matching secret key.
 *   VITE_GOOGLE_WEB_CLIENT_ID optional, mobile app only: the "Web application"
 *                           OAuth client ID from Google Cloud (the same one
 *                           Supabase's Google provider uses). Needed for the
 *                           native Google sign-in on Android and iOS.
 *   VITE_GOOGLE_IOS_CLIENT_ID optional, iOS app only: the "iOS" OAuth client ID.
 *
 * All of these values are public by design; the database's row-level security and
 * the game server function decide what a browser may do. When either is
 * missing, online play is simply hidden and the rest of the game works.
 */

/** Where the browser finds the online backend. */
export interface OnlineConfig {
  url: string;
  anonKey: string;
  /** Cloudflare Turnstile site key; when absent, sign-in shows no human check. */
  turnstileSiteKey?: string | null;
  /** Google OAuth client IDs for native sign-in in the app; absent on the website. */
  googleClientIds?: GoogleClientIds;
}

/** The Google OAuth client IDs the app's native Google sign-in needs. */
export interface GoogleClientIds {
  /** "Web application" client: the audience of the ID token Supabase checks (Android and iOS). */
  web: string | null;
  /** "iOS" client: identifies the iPhone app to Google (iOS only). */
  ios: string | null;
}

/** Reads the config from Vite's environment, or returns null if online play is not configured. */
function readConfig(): OnlineConfig | null {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  const turnstileSiteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || null;
  const googleClientIds: GoogleClientIds = {
    web: (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined) || null,
    ios: (import.meta.env.VITE_GOOGLE_IOS_CLIENT_ID as string | undefined) || null,
  };
  return url && anonKey ? { url: url.replace(/\/+$/, ''), anonKey, turnstileSiteKey, googleClientIds } : null;
}

/** The online config for this build, or null when online play is turned off. */
export const ONLINE_CONFIG: OnlineConfig | null = readConfig();

/**
 * The username of a session saved on this device, read straight from
 * supabase-js's storage entry ("sb-<project>-auth-token") so the page can say
 * who is signed in without loading supabase-js. Returns null if there is none.
 */
export function savedAccountName(config: OnlineConfig | null = ONLINE_CONFIG): string | null {
  if (!config) return null;
  try {
    const project = new URL(config.url).hostname.split('.')[0];
    const raw = localStorage.getItem(`sb-${project}-auth-token`);
    const name = raw ? (JSON.parse(raw) as { user?: { user_metadata?: { username?: unknown } } }).user?.user_metadata?.username : null;
    return typeof name === 'string' && name ? name : null;
  } catch {
    return null;
  }
}
