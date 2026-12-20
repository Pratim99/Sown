/**
 * Writes this build's settings into the native iOS project, after
 * `npx cap sync` has copied the web game in (see `npm run app:sync`).
 *
 * Today that is one value: Google Sign-In on iOS returns to the app through a
 * URL scheme made from the iOS client ID ("123-abc.apps.googleusercontent.com"
 * becomes "com.googleusercontent.apps.123-abc"), which must be listed in
 * ios/App/App/Info.plist. It is read from VITE_GOOGLE_IOS_CLIENT_ID (the
 * environment or .env), the same value the game uses at run time, so the two
 * can never disagree.
 *
 * Usage: node scripts/app-config.mjs
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLIST = join(ROOT, 'ios/App/App/Info.plist');

/** Reads KEY=value lines from .env (if any), without overriding the real environment. */
function readDotEnv() {
  const file = join(ROOT, '.env');
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) out[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

/** Turns an iOS OAuth client ID into the URL scheme Google Sign-In calls back on. */
export function reversedClientId(clientId) {
  const suffix = '.apps.googleusercontent.com';
  if (!clientId.endsWith(suffix)) throw new Error(`VITE_GOOGLE_IOS_CLIENT_ID should end with ${suffix}, got ${clientId}`);
  return `com.googleusercontent.apps.${clientId.slice(0, -suffix.length)}`;
}

/** Replaces the scheme inside the "google-sign-in" URL type of Info.plist. */
function main() {
  const clientId = process.env.VITE_GOOGLE_IOS_CLIENT_ID || readDotEnv().VITE_GOOGLE_IOS_CLIENT_ID;
  if (!clientId) {
    console.log('app-config: VITE_GOOGLE_IOS_CLIENT_ID is not set; Google sign-in stays hidden in the iOS app.');
    return;
  }
  const plist = readFileSync(PLIST, 'utf8');
  const pattern = /(<string>google-sign-in<\/string>\s*<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>)[^<]*(<\/string>)/;
  if (!pattern.test(plist)) throw new Error('app-config: the google-sign-in URL type is missing from Info.plist');
  writeFileSync(PLIST, plist.replace(pattern, `$1${reversedClientId(clientId)}$2`));
  console.log('app-config: Google sign-in URL scheme set in ios/App/App/Info.plist');
}

main();
