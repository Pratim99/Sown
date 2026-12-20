# Store listings

Text and form answers for App Store Connect and the Google Play Console,
ready to paste. Character limits are in brackets; every field here is under
its limit (`npm test` checks, see tests/storeListing.test.ts).
Screenshots: `npm run store:screenshots` makes them in `store/screenshots/` at the exact
sizes both stores accept (they are not committed; about 14 MB).

Links used by both stores:

- Privacy policy: https://wellssown.com/privacy.html
- Support / marketing site: https://wellssown.com

## Shared text

### Name [30]
Sown

### Subtitle (App Store) [30]
Sow the line, hold the wells

### Short description (Google Play) [80]
A pure-skill strategy board game. Sow your beads, hold five wells, win.

### Promotional text (App Store) [170]
No dice, no cards, no luck. Every move is yours and every consequence stays on the board. Play the computer, a friend, or ranked online.

### Keywords (App Store) [100]
strategy,board game,abstract,mancala,chess,go,two player,beads,wells,ranked,puzzle,offline

### Description [4000]
Sown is an original two-player strategy game of pure skill. There are no dice, no cards and nothing hidden: both players see everything, and every consequence stays on the board.

HOW IT WORKS
Each turn you do two things. First, place one bead from your supply on the blue entry ring around the board. Then sow: lift all of your beads from one cup and drop them one by one in a straight line, in any of eight directions. A square belongs to whoever has more beads on it. Hold five of the eight enamel wells at the end of your turn and you win.

The rules fit on a card. The strategy does not. Sowing moves your beads but leaves your opponent's behind, ties go to whoever sowed last, and a single long sow can swing three wells at once.

PLAY YOUR WAY
• Against the computer, from gentle to a Hard bot trained by self-play
• Two players on one device
• Online: casual games, or ranked best-of-five matches with a chess-style clock
• Find an opponent near your rating, or invite a friend with a code

A BOARD WORTH LOOKING AT
A real-time 3D board in black lacquer, a royal blue entry ring with gold inlay, brass cups and enamel wells, with every bead sown cup by cup. A clean flat board is one tap away.

CLIMB AND COLLECT
Earn a rating, climb the leaderboards and win streaks, and unlock flairs and titles by beating the bots and winning online. Rewards are cosmetic only: they never change how the game plays, and nothing is for sale.

Free, no ads. Plays offline against the computer. An account is only needed for online play, and you can delete it in the app at any time.

### What's new (first release) [4000]
The first release of Sown on phones and tablets.

## App Store Connect

- Primary category: Games > Board. Secondary: Games > Strategy.
- Price: Free. No in-app purchases.
- Age rating questionnaire: every content question "None". Unrestricted web access: No. User-generated content: Yes (usernames are visible to other players); there is no chat. Result should be 4+.
- Sign-in for App Review: create a test account on wellssown.com and give its email and password under App Review Information, with the note: "Online play is under the Online tab. Account deletion: Online > Delete account (bottom of the card)."
- Export compliance: already answered in Info.plist (ITSAppUsesNonExemptEncryption = NO; the app only uses standard HTTPS).

### App Privacy ("nutrition label")
Tracking: **No**, the app does not track.

| Data type | Collected | Linked to the user | Used for |
|---|---|---|---|
| Contact Info > Email Address | Yes | Yes | App Functionality |
| Contact Info > Name (only via Google/Apple sign-in) | Yes | Yes | App Functionality |
| Identifiers > User ID | Yes | Yes | App Functionality |
| Usage Data > Product Interaction (online games played) | Yes | Yes | App Functionality |
| Other User Content (username) | Yes | Yes | App Functionality |
| Everything else (location, contacts, health, purchases, browsing, diagnostics, ...) | No | | |

## Google Play Console

- App category: Game > Board. Tags: Abstract strategy, Board, Two player.
- Contains ads: No. In-app purchases: No.
- Content rating (IARC): no violence, no sexual content, no gambling, no profanity; users can interact (usernames only, no chat). Should come out as Everyone / PEGI 3.
- Target audience: 13 and over (accounts are not meant for under-13s, matching the privacy policy).
- App access: "All or some functionality is restricted" > give the same test account as for App Review.

### Data safety
- Does the app collect or share user data? **Collects; does not share.**
- Is all data encrypted in transit? **Yes.**
- Can users ask for their data to be deleted? **Yes**, in the app (Online > Delete account) and by email to privacy@wellssown.com.
- Account deletion URL (required): https://wellssown.com/privacy.html#deleting-your-account

| Category > type | Collected | Optional? | Purpose |
|---|---|---|---|
| Personal info > Email address | Yes | Required for online play | Account management, App functionality |
| Personal info > Name (Google sign-in only) | Yes | Optional | Account management |
| Personal info > User IDs | Yes | Required for online play | Account management, App functionality |
| App activity > App interactions (online games) | Yes | Required for online play | App functionality |
| App activity > Other user-generated content (username) | Yes | Required for online play | App functionality |
| App info and performance, Device or other IDs, Location, Financial, ... | No | | |
