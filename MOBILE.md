# Sown on iPhone and Android

The mobile apps are the same game as wellssown.com, wrapped in a native shell
with [Capacitor](https://capacitorjs.com). The 3D board, the computer
opponents and online play all run from the same TypeScript code; only a few
things change inside the app:

| | Website | App |
|---|---|---|
| Game files | downloaded from wellssown.com | inside the app (plays offline against the computer) |
| Google sign-in | Google's web page and back | the phone's own Google sheet |
| Apple sign-in | Apple's web page and back (if turned on) | the phone's own Apple sheet (iOS only) |
| Links you share (invites) | this page | always https://wellssown.com |
| Account emails (reset, confirm) | return to this page | open wellssown.com; then sign in to the app |
| Offline | after one visit, through the service worker | always |

The website is also installable now ("Add to Home Screen" / "Install app"),
with its own icon, and works offline against the computer.

## Where things are

| Path | What it is |
|---|---|
| `capacitor.config.ts` | app ID, app name, splash and status bar, which sign-in SDKs are bundled |
| `ios/` | the Xcode project (Swift Package Manager, no CocoaPods) |
| `android/` | the Android Studio / Gradle project |
| `assets/` | source art for the icon and splash; `npm run app:art` redraws it and cuts every size |
| `src/platform/` | where the game is running (`app.ts`), the phone shell (`nativeShell.ts`), the website's service worker (`serviceWorker.ts`) |
| `src/online/nativeSignIn.ts` | native Google / Apple sign-in, handed to Supabase as an ID token |
| `public/` | web app manifest, website icons |
| `src/platform/sw.js` | the website's service worker (cache name set at build time, see `deploy/serviceWorker.ts`) |
| `supabase/migrations/20261218100000_delete_my_account.sql` | in-app account deletion (both stores require it) |
| `.github/workflows/mobile.yml` | builds an installable Android APK and an iOS simulator build on every pull request |

## Building

Needs Node 24 (the Capacitor 9 command line refuses older), plus Xcode on a
Mac for iOS and Android Studio for Android.

```sh
npm ci
npm run app:sync      # build the game, copy it into ios/ and android/, apply settings
npm run app:ios       # ... and open Xcode
npm run app:android   # ... and open Android Studio
```

Run `npm run app:sync` after every change to the game. The online settings
come from `.env` exactly as for the website (`VITE_SUPABASE_URL`,
`VITE_SUPABASE_ANON_KEY`, `VITE_TURNSTILE_SITE_KEY`), plus the two Google
client IDs below.

**Try it on Android without any store account:** every pull request's
"Mobile apps" check uploads `sown-android-debug` (an APK). Download it from
the check's Summary page, copy it to the phone and open it (allow installing
unknown apps when asked). Google sign-in will not work in that build (it is
signed with a throwaway key Google does not know); email sign-in and
everything else does.

## Pratim's setup checklist

Things only the account owner can do, roughly in order. None of it is needed
for the website.

**1. Store accounts**
- [ ] Apple Developer Program, $99 a year: https://developer.apple.com/programs/enroll/ (identity check can take a few days).
- [ ] Google Play Console, $25 once: https://play.google.com/console/signup.
- [ ] New *personal* Play accounts must run a **closed test with at least 12 testers for 14 days** before the app can go public. Start this as soon as the first build is uploaded.

**2. Google sign-in in the app** (Google Cloud console, the project that already holds the website's Google client)
- [ ] Create an OAuth client of type **iOS** with bundle ID `com.wellssown.sown`.
- [ ] Create an OAuth client of type **Android** with package `com.wellssown.sown` and the SHA-1 of the signing key. Use the SHA-1 shown in Play Console > Setup > App signing (and a second Android client for your local debug key if you want Google sign-in in debug builds).
- [ ] Supabase dashboard > Authentication > Sign In / Providers > Google: add the iOS client ID to **Client IDs** after the existing web client ID (comma separated).
- [ ] GitHub repository variables (and your local `.env`): `VITE_GOOGLE_WEB_CLIENT_ID` = the existing web client ID, `VITE_GOOGLE_IOS_CLIENT_ID` = the new iOS client ID.

**3. Sign in with Apple** (Apple requires it in the iOS app because Google sign-in is offered)
- [ ] Apple Developer > Identifiers: the App ID `com.wellssown.sown` with **Sign in with Apple** ticked (Xcode does this when you first sign the app).
- [ ] For the website too: a Services ID (e.g. `com.wellssown.web`) with return URL `https://nsbgnsejongnvenuugcr.supabase.co/auth/v1/callback`, and a Sign in with Apple key (.p8).
- [ ] Supabase > Providers > Apple: turn on; **Client IDs** = `com.wellssown.sown,com.wellssown.web`; secret key generated from the .p8 (Supabase's page has a generator). The secret **expires every 6 months**; set a reminder.
- Turning Apple on also shows "Continue with Apple" on the website, so that someone who signed up with Apple on an iPhone can sign in on a computer too.

**4. First builds**
- [ ] iOS: on the Mac, `npm run app:ios`, choose your team under Signing & Capabilities, then Product > Archive > Distribute to App Store Connect (TestFlight).
- [ ] Android: in Android Studio, Build > Generate Signed App Bundle (create an upload key and **back it up**; Play needs the same key for every update), upload to the closed test track.

**5. Store listings**
- [x] Privacy policy: https://wellssown.com/privacy.html (`public/privacy.html`, also linked at the bottom of the game's panel, and bundled in the apps).
- [ ] Make `privacy@wellssown.com` reach you (Cloudflare dashboard > wellssown.com > Email > Email Routing, forward to your own address). The policy gives it as the contact.
- [ ] Paste the text and form answers from [store/listing.md](store/listing.md): name, subtitle, descriptions, keywords, App Privacy, Data safety, age ratings.
- [ ] Upload the screenshots and Play feature graphic from `npm run store:screenshots` (iPhone 6.9", iPad 13", Android phone, at the exact sizes required).

### Privacy policy: what it must cover

Update `public/privacy.html` and the App Privacy / Data safety answers in
`store/listing.md` together whenever the game starts storing something new:
today that is email, Google/Apple name, username, online games and matches,
rating, streaks and rewards, matchmaking and activity times, rate-limit
counters, and the providers Supabase, Cloudflare (hosting, Turnstile, Web
Analytics), Google and Apple.

**Before publishing, test on real phones:** email sign-in with the "are you
human?" check on an iPhone. Turnstile is served to the app as
`capacitor://wellssown.com`, which Cloudflare does not document; if the check
fails there, the fix is to drop Turnstile for the app's email form (native
Google/Apple sign-in never needs it).

## Technical debt and follow-ups

- **Invite and email links open the website, not the app.** Universal Links
  (iOS) and App Links (Android) would open the app instead; they need
  `/.well-known/` files on wellssown.com and the app's signing details, so they
  wait until the store accounts exist.
- **The Info.plist Google URL scheme is written by `npm run app:sync`**
  (`scripts/app-config.mjs`), so the file changes once the iOS client ID is
  set. Commit that change; the client ID is public.
- **The app ID `com.wellssown.sown` cannot change after the first store
  upload.** It is written in `capacitor.config.ts`, `APP_ID` in
  `src/platform/app.ts` and both native projects; `tests/platform/app.test.ts`
  fails if they disagree.
- **No push notifications yet** ("your turn" in a long game). Possible later
  with Firebase Cloud Messaging and APNs.
