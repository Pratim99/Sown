# Sown — playable web version

Sown is an original two-player abstract strategy game: no luck, nothing hidden,
every consequence stays on the board. The name comes from its core move: every turn you
**sow** a stack of beads along a line, one per space. (The game was first called *Five
Wells*, after the five wells you need to win; the rules are unchanged.) This repository is a playable browser version
written in TypeScript, with a computer opponent and a test suite, used for playtesting
the rules before the physical board is built.

The board is a **real-time 3D model** (Three.js) of the planned physical board: a
**black lacquer** board with 8 x 8 carved cups, an entry ring of **royal blue
lacquer** with **gold inlay**, a **brass cup** in each ring cell and a gold compass star in
each corner, and the eight wells lined in glossy enamel (crimson for the four outer wells,
emerald for the four inner pinwheel wells), each with a gold bezel. Beads are
glossy and cast shadows into the cups, and sowing is animated like a hand dropping one
bead per cup. A lighter **Simple** (flat SVG) board is one click away, and is used
automatically where 3D isn't available.

**Play it now:** https://wellssown.com (installable as an app from the browser menu)

**iPhone and Android apps:** the same game in a native shell built with Capacitor
(`ios/`, `android/`). How to build them, what changes inside the app, and the store
setup steps are in [MOBILE.md](MOBILE.md).

## Quick start

You need Node.js 22 or newer (what CI uses; the mobile app build needs 24).

```bash
npm install
npm run dev        # opens a local server, usually http://localhost:5173
```

Other scripts:

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server with hot reload |
| `npm run build` | Type-check, then build a static site into `dist/` |
| `npm run preview` | Serve the built `dist/` folder locally |
| `npm test` | Run the Vitest suite (about 5 seconds) |
| `npm run typecheck` | Run the TypeScript compiler in strict mode, no output; then again on `server/` without browser types (`server/tsconfig.json`) |
| `npm run lint` | Lint with oxlint (`.oxlintrc.json`), then check that every function and method has a comment saying what it does (`scripts/check-comments.mjs`) |
| `npm run test:coverage` | The Vitest suite with coverage; fails if a logic folder drops below its floor (`COVERAGE_FLOORS` in `vite.config.ts`) |
| `npm run test:e2e:matchmaking` | Two browsers find each other with **Find opponent** (same setup as `test:e2e`) |
| `npm run test:e2e:abandon` | A player walks away from a ranked match and loses it, in real time (about 2.5 minutes) |
| `npm run db:types` | Regenerate `src/shared/database.types.ts` from the migrations (needs the local Supabase stack); CI checks it is up to date |
| `npm run build:functions` | Bundle the online server function for Supabase |
| `npm run test:e2e` | Two-browser online test (needs the local Supabase stack and `npm run dev`) |
| `npm run app:sync` | Build the game and copy it into the iOS and Android projects (Node 24; see [MOBILE.md](MOBILE.md)) |
| `npm run app:ios` / `npm run app:android` | The same, then open Xcode / Android Studio |
| `npm run app:art` | Redraw the app icon and splash screen and cut every size |

The built site in `dist/` is plain static files, so it can be hosted anywhere. This repo
publishes it automatically: `.github/workflows/deploy.yml` runs the tests, builds, and
deploys on every push to `main`. It deploys to **Cloudflare Pages** once Cloudflare is set
up, and to GitHub Pages until then (and, once configured, it also updates the online
backend; see [Online play: setup](#online-play-setup) and [Cloudflare: setup](#cloudflare-setup)). It must be served over http, not opened from disk,
because the computer opponent runs in a module Web Worker.

**The old GitHub Pages address.** The game used to live at `https://pratim99.github.io/Sown/`.
Once it deploys to Cloudflare, each deploy replaces that copy with a small "Sown has moved"
page (`deploy/redirectPage.ts`, written by `scripts/build-redirect.mjs`) instead of an
outdated game. It forwards to the game's address (`https://wellssown.com`, see [Domain](#domain-wellssowncom)) at once and keeps the query string and
fragment, so old bookmarks, invite links (`?game=CODE`) and links in emails sent before
the move all still work; it is also served for every other old path, tells search engines
the new address, and works without JavaScript.

## The rules in one minute

- **Board:** a 10 x 10 grid. The middle 8 x 8 is the **field** (squares a1 to h8). The 36
  spaces around it are the **entry ring**, which never scores.
- **Wells:** eight marked field squares: b7, g7, b2, g2 (outer) and e6, c5, f4, d3 (inner
  pinwheel). No row, column or diagonal (no line a sow can follow) passes through more than two wells.
- **Supply:** each player (Dark, who moves first, and Light) starts with 28 beads off the board.
- **A turn:** 1) **Place** one bead from your supply on any ring space (skipped once your
  supply is empty). 2) **Sow** (mandatory): pick any space holding your beads, lift *all
  of your* beads from it (the opponent's stay), and drop one per space in a straight line
  in one of 8 directions. The whole line must fit on the board. You may not place a bead
  where it would leave you no legal sow (only a 10th bead of yours on one ring space can).
- **Ownership:** a field square belongs to whoever has more beads on it. A tied square
  belongs to nobody, except a tied **well**, which belongs to whoever last sowed onto it.
- **Win:** own **5 of the 8 wells** at the end of your own turn.
- **Fallback:** if nobody gets there, play continues until every bead is placed plus 10
  sow-only rounds (76 turns in total). Then most squares wins, then most beads on your own
  squares, otherwise a draw.

The full rulebook with diagrams is the separate rulebook document (written under the
game's first name, Five Wells; the rules are the same).

## How to play in the browser

- **Mode:** pick *2 players* (pass and play on one screen), *vs Computer* (then choose
  your side and a level: easy, medium, hard) or *Online* (see below). Settings are remembered.
- **Board style** (toolbar at the top of the side panel): *3D* or *Simple*. In 3D, **Top view** looks
  straight down so bead counts read like the flat board, and **Tilted view** returns to the
  table view. With a mouse you can also drag to tilt and turn the board and scroll to zoom.
  On touch screens dragging scrolls the page instead, so use the view button. The choice is
  remembered. *Simple* is lighter on old phones and best with a screen reader.
- **Place step:** the ring spaces glow. Click or tap one.
- **Sow step:** spaces holding your beads glow. Click one to select it and eight gold
  arrows appear around it; directions that don't fit are faded. Hover an arrow to preview
  where each bead lands, then click it. On a touch screen, tap once to preview and again
  to confirm.
- **Undo** steps back a turn (against the computer, back to your last decision).
  **Esc** clears a selection, **Ctrl/Cmd+Z** undoes.
- The side panel shows each player's supply, wells (out of 5) and squares, the turn
  counter, a move log, and a "How to play" summary. A banner announces the winner and why.

### Playing online

- Press **Sign in to play online** under the title (or choose the **Online** mode), then sign
  in or create an account (email, password, username), or press **Continue with Google**.
  Once signed in, that button shows your username and rating and takes you back to your
  online lobby.
- **Google accounts** choose their public username the first time (or keep the
  `player_…` name they were given). Your Google name is never shown to other players
  unless you type it in yourself. The Google button appears only when Google sign-in is
  turned on in the Supabase project (see [Google sign-in: setup](#google-sign-in-setup)).
- **Forgot your password?** under the sign-in form emails you a reset link. The link opens
  the game signed in and asks for a new password (typed twice) before anything else; then
  you are back in your lobby. Each link works once and expires after an hour. **Cancel and
  sign out** leaves your old password as it was.
- Pick a **game type**, then **New game**: it shows an **invite link** (and a 6-letter
  code). Send it to your opponent; play starts as soon as they open it and sign in.
  Anyone can also type the code into **Join**.
  - **Ranked match · best of 5 · 10+5**: up to five games against the same opponent,
    colours swapping every game (you choose your colour for game 1). A win scores 1, a
    draw ½. The match ends as soon as one player can't be caught (3–0 ends after three
    games); after five games, equal points is a drawn match. When a game ends, the next one
    is ready at once and the card offers **Play game N**. There is a 30-second break first:
    Dark's clock only starts when it ends or when Dark makes a first move, whichever is
    sooner, so nobody loses time reading the last result. Ratings change once, at the end
    of the match.
  - **Casual game · 15+10 · unrated**: a single game that doesn't touch ratings.
- Moves appear on both screens live. Games are saved on the server, so you can close the
  tab, reload, or switch devices: the lobby lists your unfinished games under *Your games*.
- **Rematch.** After a casual game, or once a ranked match is over, **Rematch** offers your
  opponent another one of the same kind with colours swapped. Their card shows the offer
  live (and their lobby lists it): **Accept** starts it on both screens, **Decline** turns
  it down, and you can **Withdraw** it until then. If you both press Rematch, the second
  press accepts the first. A ranked rematch is a new best-of-5 match.
- **Recent games.** The lobby lists your last finished casual games and ranked matches
  (opponent, result, score and rating change). **Review** opens one; under any finished
  game, ⏮ ◀ ▶ ⏭ step through its moves, and the game numbers switch between the games
  of a ranked match.
- **Resign** (in a ranked match, **Resign game**) ends the game as a loss. In a ranked
  match, **Concede match** ends the whole match as a loss, so nobody has to sit out the
  remaining games. Both ask for a second click to confirm. **Lobby** leaves the screen
  without ending the game.
- **Chess clocks.** Each player has a bank of thinking time for the whole game: **15
  minutes** in casual games, **10 minutes** in ranked ones. Your clock runs only during
  your own turn (placement and sow together), and every turn you finish adds an
  increment back: **10 seconds** casual, **5 seconds** ranked. The card shows both clocks
  and how long the player to move has left. Run out and you lose that game on time: the
  server refuses a late move, and either player's browser ends the game when the clock
  hits zero, so leaving cannot stall it.
- **Ratings.** Only ranked matches are rated: when a match ends, both players' Elo ratings
  change once. Everyone starts at 1200. The margin counts: a 3–0 sweep scores 1, 3–1
  scores 0.75 and 3–2 scores 0.6, while a conceded or abandoned match scores 1 for the
  winner. For their first 10 ranked matches a player's rating is provisional, shown with a
  "?", and moves twice as fast (K = 40) so they reach their level quickly; after that K is
  20. Ratings never drop below 100. The **Leaderboard** card shows the top 10 players
  with at least 5 ranked matches. Your rating and win–loss–draw record (of rated results)
  are shown in the lobby.
- Online play only appears when the site was built with a backend configured (see
  [Online play: setup](#online-play-setup)); without it the rest of the game works as before.

#### Finding an opponent (matchmaking)

Instead of sending an invite, pick a **Game type** in the lobby and press **Find opponent**.
The card shows how long you have been looking and, for ranked, which ratings it accepts
right now; **Cancel search** stops it. As soon as someone else is looking for the same type
of game, you are both taken straight into it, with colours drawn at random (in a ranked
match, for game 1; they swap every game as usual).

- **Ranked** pairs you by Elo rating, the way chess sites do: at first only with someone
  within **100 points** of you, widening by **50 points every 5 seconds**, and after a
  **minute** with anyone looking for a ranked match. Both players must be inside each
  other's range, and the closest rating is preferred.
- **Casual** pairs whoever has waited longest, whatever their rating.
- You cannot be paired with yourself (not even from a second device), cannot look for a
  ranked match while one of yours is still being played, and cannot look for any game
  once you have **3 games in progress**.
- Close the tab or lose your connection and you leave the queue, so nobody is paired with
  a player who has gone.

#### Leaving a game

A player who stops using the page during **their own turn** for **2 minutes** (no mouse,
touch, key, wheel or scrolling, or the tab closed) is counted as having left. Their opponent's
browser then ends the game for them, so nobody has to watch a whole clock run down:

- **Casual:** the player who left loses the game.
- **Ranked:** the player who left forfeits the **whole match**, and the ratings change for the
  match as usual, so the Elo goes to the player who stayed.
- Waiting during your opponent's turn never counts, and phones count taps and scrolling.
- After 90 idle seconds in your turn the card warns you: *Still there? Move the mouse or tap
  the board.*

## Project structure

The rules for what may import what, and where new code goes, are in [docs/architecture.md](docs/architecture.md).

```
sown/
├── index.html              Page shell: top bar, board (as large as the window allows), panel with board toolbar
├── vite.config.ts          Build: Tailwind plugin, worker format, relative base path
├── .env.example            Online settings for local development (copy to .env.local)
├── deploy/
│   ├── headers.ts          Security headers (CSP and others) written to dist/_headers at build
│   ├── serviceWorker.ts    The service worker's cache name, set from each build's files
│   └── redirectPage.ts     The "Sown has moved" page that replaces the old GitHub Pages copy
├── .oxlintrc.json          Lint rules (oxlint): correctness, ===, no `any`, type-only imports, no import cycles,
│                           and the code boundaries (server and src/shared never import browser-only code)
├── scripts/
│   ├── check-comments.mjs  Fails if a function or method has no comment saying what it does
│   ├── build-functions.mjs Bundles server/functions/*.ts into supabase/functions/*/index.js
│   └── build-redirect.mjs  Writes the redirect site for the old GitHub Pages address
├── server/                 Online play, server side (runs as a Supabase Edge Function)
│   ├── game/
│   │   ├── service.ts      Create / join / move / resign / cancel, checked by the rules engine and the clock
│   │   ├── match.ts        What a finished ranked game does to its match: score, next game, result
│   │   ├── timeout.ts      Ending a game whose clock ran out
│   │   ├── matchmaking.ts  Find opponent: join / check in / pair / cancel, abuse guards (QueueStore interface)
│   │   ├── abandon.ts      Leaving a game: activity reports, and ending a game whose mover left
│   │   ├── rematch.ts      Rematches: offer (colours swapped), accept, both asking at once
│   │   ├── handler.ts      HTTP layer: CORS, sign-in check, request parsing, rate limits, error codes
│   │   ├── rateLimit.ts    Per-account request limits (general, new games, join attempts)
│   │   ├── supabaseStore.ts  GameStore over the Supabase database
│   │   ├── supabaseQueue.ts  QueueStore over the Supabase database (atomic SQL functions)
│   │   └── supabaseRateLimiter.ts  Rate-limit counters in the database (one atomic upsert)
│   └── functions/
│       └── game.ts         Edge Function entry point (wires the handler to Supabase)
├── supabase/               Supabase project: config and database migrations
│   ├── config.jsonc        Local stack settings and the `game` function entry
│   └── migrations/         Tables, security rules, rating function, live-update trigger
├── src/
│   ├── brand.ts            The game's name, tagline and storage prefix, in one place
│   ├── main.ts             Entry point: loads CSS, mounts the GameController
│   ├── core/               The rules engine (no DOM, no AI, pure functions)
│   │   ├── types.ts        GameState, Move, Player, RuleConfig and the default rules
│   │   ├── board.ts        Geometry: ring vs field, wells, 8 directions, cell names, sow paths
│   │   ├── rules.ts        newGame, legalMoves, applyMove, ownership, win and fallback scoring
│   │   └── index.ts        Public entry point for the engine
│   ├── shared/             Online rules the browser and the server both run (no DOM, no Supabase;
│   │   │                   server/tsconfig.json type-checks it without browser types)
│   │   ├── database.types.ts  The database schema as types, generated by `npm run db:types`
│   │   ├── database.ts     AppDatabase (the schema plus corrections), fromRow and asJson
│   │   ├── protocol.ts     Game row, requests, move parsing, replay
│   │   ├── match.ts        Best-of-5 rules (colours, points, when a match is decided)
│   │   ├── rating.ts       Elo rules (match score by margin, K-factors, floor, provisional "?")
│   │   ├── turnClock.ts    The chess clocks (15+10 casual, 10+5 ranked), time left, timeouts
│   │   ├── matchmaking.ts  Who may be paired (widening Elo range, heartbeats, choice of opponent)
│   │   └── presence.ts     When an idle player counts as having left (2 minutes in their turn)
│   ├── online/             Online play, browser side only (no DOM)
│   │   ├── backend.ts      OnlineBackend: accounts, profiles, leaderboard, requests, live updates
│   │   ├── turnstile.ts    Cloudflare Turnstile: loads the script, runs the "are you human?" check
│   │   ├── authRedirect.ts Reads what an account email's link (password reset, confirm email) brought back
│   │   └── config.ts       Reads VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY / VITE_TURNSTILE_SITE_KEY
│   ├── game/               The local game without the page (no DOM; tests/game.test.ts)
│   │   ├── history.ts      GameHistory: the position, turn starts for Undo, half-moves, the move log
│   │   ├── notation.ts     Move-log text and status strings
│   │   ├── settings.ts     Mode, side and level settings, and reading saved ones
│   │   ├── botTally.ts     When a game against the computer counts towards rewards
│   │   └── onlineSync.ts   How to bring the board in line with the server's move list
│   ├── platform/
│   │   └── storage.ts      Saved preferences in localStorage, carrying over pre-rename keys
│   ├── ai/                 The computer opponent
│   │   ├── client.ts       requestAiMove(state, level): runs the search in a Worker
│   │   ├── worker.ts       Web Worker entry that runs the search off the main thread
│   │   ├── search.ts       Whole-turn alpha-beta: beams, iterative deepening, killers, TT
│   │   ├── tt.ts           Transposition table in fixed-size typed arrays
│   │   ├── evaluate.ts     Static evaluation of a position
│   │   ├── fastboard.ts    Fast typed-array board with incremental Zobrist hashing
│   │   └── rng.ts          Seeded random numbers (repeatable games in tests)
│   ├── ui/                 Everything on screen
│   │   ├── GameController.ts  Wires input, the computer's turns and online play to game/ and draws the result
│   │   ├── Panel.ts        Side panel: status, player cards, controls, log, rules
│   │   ├── EndBanner.ts    End-of-game banner
│   │   ├── Wordmark.ts     Logomark and name shown in the top bar
│   │   ├── dom.ts          Small typed DOM and SVG helpers
│   │   ├── online/         The online cards
│   │   │   ├── OnlineCoordinator.ts  Sign-in, lobby, live game, ordered move sending
│   │   │   ├── Matchmaker.ts   Find opponent in the browser: check-ins, queue channel, timer, cancel
│   │   │   ├── ActivityWatcher.ts  Notices mouse, touch and keys; reports activity in the game on screen
│   │   │   ├── history.ts  Recent games list and the rematch line under a finished game (pure)
│   │   │   └── OnlineView.ts   Sign-in form, lobby, game card, leaderboard (DOM only)
│   │   └── board/          The board, in two interchangeable renderers
│   │       ├── types.ts        BoardRenderer interface, OverlaySpec, handler types
│   │       ├── overlay.ts      buildOverlay: targets, arrows, sow ghost and last-move marks for a position
│   │       ├── BoardSwitcher.ts  Shows the flat board at once, lazy-loads 3D, falls back
│   │       ├── ViewToolbar.ts  3D / Simple switch and Top / Tilted view button
│   │       ├── motion.ts       Animation helpers (Motion for DOM, a tiny tween for 3D)
│   │       ├── geometry.ts     Board proportions shared by both renderers
│   │       ├── svg/            The flat board
│   │       │   ├── BoardView.ts    SVG board: artwork layer plus a live layer
│   │       │   └── svgDefs.ts      SVG filters and gradients: black slab, lacquer, gold, brass, enamel, beads
│   │       └── three/          The 3D board (its own lazily loaded chunk)
│   │           ├── Board3D.ts      Renderer, lights, render-on-demand, picking, animations
│   │           ├── boardModel.ts   Black slab, carved cups, entry ring, brass cups, well bezels
│   │           ├── pieces.ts       Instanced beads, count badges, ownership marks
│   │           ├── overlay.ts      Highlights, arrows, sow preview, last-move marks
│   │           ├── cameraRig.ts    Camera framing, tilt/top presets, drag controls
│   │           ├── materials.ts    Physically based black lacquer, ring lacquer, enamel, gold, brass and bead materials
│   │           ├── slab.ts         Procedural black slab maps with engraved gold coordinates
│   │           ├── textures.ts     Procedural lacquer ring with gold inlay, contact shadow
│   │           ├── labels.ts       Cached sprite labels (badges, step numbers)
│   │           └── layout.ts       Pure 3D layout math (unit-tested)
│   └── styles/
│       ├── main.css        Tailwind entry, theme palette, shared card and button styles
│       └── board2d.css     Styles for the flat SVG board
└── tests/                  Vitest suite
    ├── rules.test.ts       Every rule from the rulebook, bad-input checks, and invariants over random games
    ├── fastboard.test.ts   The AI's fast board agrees with the engine over random games
    ├── tt.test.ts          Zobrist hashing and the transposition table
    ├── ai.test.ts          Legal turns at every stage, takes wins, blocks threats, never mutates input
    ├── features.test.ts    The learned evaluation: weights, colour symmetry, tactics
    ├── selfplay.test.ts    Full games between levels finish; medium and hard beat easy
    ├── notation.test.ts    Move log, turn counter and end-of-game text
    ├── boardModel3d.test.ts  The 3D cup shape matches the bead layout
    ├── layout3d.test.ts    3D layout math: picking, cup shape, bead placement
    ├── storage.test.ts     Saved preferences: namespacing, pre-rename migration, broken storage
    ├── online/
    │   ├── service.test.ts     Server rules, HTTP handler and rate limits with in-memory fakes
    │   ├── match.test.ts       Best-of-5 scoring, colours and when a match is decided
    │   ├── rating.test.ts      Elo by match margin, K-factors, floor, zero-sum
    │   ├── tiers.test.ts       Rank tiers, unranked players, progress to the next tier
    │   ├── leaderboards.test.ts  Shared ranks, this week's climbers, win rates, streak flames
    │   ├── rankedMatch.test.ts  Ranked matches on the server: next games, sweeps, game 5, conceding
    │   ├── rematch.test.ts      Rematches: offer, accept, decline, withdraw, both asking, ranked
    │   ├── history.test.ts      Recent games list and rematch states
    │   ├── turnClock.test.ts   Chess clocks: charging, increments, late moves, timeout claims
    │   ├── turnstile.test.ts   The human check: tokens, single use, expiry, script loading
    │   ├── passwordReset.test.ts  Reading email-link results, friendly auth error messages
    │   ├── googleSignIn.test.ts   When a signed-in account still has to choose a username
    │   ├── memoryStore.ts      In-memory GameStore used by the unit tests
    │   ├── memoryRateLimiter.ts  In-memory RateLimiter with a controllable clock
    │   ├── memoryQueue.ts      In-memory QueueStore that creates games in a MemoryStore
    │   ├── matchmaking.test.ts  Pairing rules, seek / cancel flows and the handler, in memory
    │   ├── matchmaking.integration.test.ts  Matchmaking on the real stack: ranges, races, privacy
    │   ├── abandon.test.ts     Leaving a game: idle rules, own turn only, casual loss, ranked forfeit
    │   ├── abandon.integration.test.ts  Leaving a game on the real stack: claims, rating, private activity
    │   ├── supabase.integration.test.ts  Full online game against a real Supabase stack
    │   ├── security.integration.test.ts  Private invite codes, deleted accounts, bad ids
    │   ├── ratingParity.integration.test.ts  The database's rating changes match rating.ts, case by case
    │   ├── turnClock.integration.test.ts  Clocks charged and enforced by the real database
    │   ├── rankedMatch.integration.test.ts  A whole ranked match, rated once, on the real stack
    │   ├── passwordReset.integration.test.ts  Real reset email, single-use link, new password works
    │   └── googleSignIn.integration.test.ts   Google is offered, the redirect to Google, choosing a username
    ├── deploy/
    │   ├── headers.test.ts     The generated security headers allow exactly what the build uses
    │   ├── migrations.test.ts  Migration files are well named and never share a version
    │   ├── serviceWorker.test.ts  The service worker's cache name follows the build
    │   └── redirectPage.test.ts  The redirect page: https only, escaping, fallbacks
    ├── e2e/
    │   ├── online.e2e.mjs      Two browsers play a ranked match through the real UI
    │   ├── passwordReset.e2e.mjs  Forgot password, real email, new password, through the real UI
    │   ├── googleSignIn.e2e.mjs   Google button up to Google's door; a Google account picks its username
    │   ├── redirect.e2e.mjs       Old GitHub Pages links land on the new address, query and fragment kept
    │   ├── matchmaking.e2e.mjs    Browsers find each other with Find opponent, cancel, close mid-search
    │   └── abandon.e2e.mjs        A player walks away from a ranked match and forfeits it, in real time
    ├── bench.test.ts       Optional match benchmark (BENCH=1)
    ├── ttbench.test.ts     Optional search-speed benchmark (BENCH=1)
    └── helpers.ts          Test helpers to build positions and play games
```

Every file opens with a comment that explains its role, and every function and method
has a comment explaining what it does.

## How it works

### Rules engine (`src/core`)

The engine is the single source of truth for the rules, and both the UI and the tests
use it. A `GameState` is plain data: bead counts per cell for each player, who last
sowed onto each cell (for the tied-well rule), supplies, whose turn it is, the current
step (`place`, `sow` or `over`), the turn count and the result.

Every function is **pure**: `applyMove(state, move)` returns a new state and never
changes the old one. That makes undo trivial (keep a list of past states), makes the
AI safe (it can't corrupt the real game), and makes tests easy to write.

A turn is two half-moves. `applyMove` with a placement moves the game to the sow step.
`applyMove` with a sow drops the beads, records the last sower on each cell, then ends
the turn: it checks whether the mover now owns 5 wells, checks the 76-turn limit and
scores the fallback if it's reached, and hands the turn to the other player. Illegal
moves throw an error rather than being silently ignored.

`RuleConfig` holds the tunable numbers (beads per player, wells to win, extra rounds),
so a variant can be tried with `newGame({ beadsPerPlayer: 24, wellsToWin: 5, extraRounds: 10 })`.

### Computer opponent (`src/ai`)

The AI plans a **whole turn** (placement plus sow) as one decision, because a placement
only makes sense together with the sow that follows it. From the start position that is
roughly 36 placements times dozens of sows per turn.

- **Search:** negamax with alpha-beta pruning over whole turns. Each position's turns are
  first scored with the evaluation, and only the best few are searched deeper (a *beam*).
  The last level is always searched in full, so the AI sees every reply that could win
  immediately. If every candidate loses, it widens the search until it finds a block.
- **Evaluation:** adapted from the C engine used for the balance testing. It counts
  wells and squares owned, safe margins, central squares and pressure from neighbouring
  beads, plus a threat term: how many wells each side could grab with its next sow.
- **Levels:** *easy* looks one turn ahead with some randomness; *medium* looks at its own
  turn and every reply; *hard* searches deeper with iterative deepening for up to 1.5 s.
  All levels always take a winning move. In self-play medium beat easy 8 of 10 games and
  hard beat medium 10 of 10.
- **Off the main thread:** the search runs in a Web Worker so the page stays responsive.
  The client remembers the sow it planned with its placement and replays it.
- **Search speed-ups.** The search runs on a typed-array board (`FastBoard`) and uses two
  classic techniques. *Killer turns*: for each depth it remembers the last turns that
  refuted a line and tries them first, so most positions are dismissed after one or two
  evaluations instead of scoring every turn (about 4x less work at the same depth).
  *Transposition table* (`src/ai/tt.ts`): every position has a 64-bit Zobrist key that is
  updated incrementally as beads move. Results are stored under that key with their depth,
  score bound and best turn, so a position met again (on the next deepening pass, by
  another move order, or on the computer's next turn) is reused or searched best-turn-first.
  Scores are reused only when the earlier search used the same depth and beam widths, so
  the table never changes what the search would conclude. On 12 benchmark positions hard
  now completes depth 4.3 on average within its 1.5 s budget, up from 3.8; at a fixed
  depth of 4 it searches 1.2 million turns instead of 4.8 million and picks the same moves.
  Run `BENCH=1 npx vitest run tests/ttbench.test.ts` (add `BENCH_TT=0` to switch the
  table off).

### User interface (`src/ui`)

`GameController` owns the game: the current state, a history of states for undo, the
move log, the current selection, and the computer's turns. It asks the board and the
`Panel` to redraw whenever something changes. A counter cancels stale animations and
computer replies after New game or Undo.

**One board contract, two renderers.** The controller only talks to the `BoardRenderer`
interface (`ui/board/types.ts`): draw a position, draw an overlay (highlights, selection,
arrows, sow preview, last move), animate a placement, animate a sow, and report clicks.
Two classes implement it:

- `svg/BoardView` draws the flat board in SVG: a heavy artwork layer (black slab,
  lacquer ring from SVG noise filters, gold inlay, brass cups, carved cups and enamel
  wells) drawn once, and a light live layer
  for beads and highlights.
- `three/Board3D` draws the 3D board with Three.js.

`BoardSwitcher` implements the same interface and forwards to whichever board is
showing. It builds the flat board immediately, so the game is playable on the first
paint. If 3D is wanted and WebGL works, it downloads the Three.js chunk in the background
when the browser is idle, builds the 3D board off-screen, and cross-fades to it once the
first frame is drawn. If WebGL is missing, fails, or the browser later drops the GPU
context, it falls back to the flat board and says so in the toolbar.

**The 3D board** (`ui/board/three`):

- *Model:* the black slab is one extruded square (small eased corners) with an opening
  over every field cell. Each opening holds a shallow spherical bowl (enamel-lined for
  wells, with a gold bezel). The lacquer ring is a thin extruded band on top, with
  a brass cup (rolled rim plus a darker dish) in each of the 32 side cells; the four
  corner cells carry inlaid compass stars instead. All sizes come from the same
  proportions as the flat board.
- *Materials:* physically based. Satin black lacquer (with a thin soft clearcoat),
  satin royal-blue lacquer, glazed enamel, polished gold and brass, and glossy
  clearcoated beads, lit by a warm key light that casts bead
  shadows plus a soft room environment for reflections.
- *Textures are painted in code.* `slab.ts` builds the black slab's maps (colour, normal
  and roughness): near-black with a faint tonal drift, a satin roughness speckle, and the
  coordinates engraved into the height map and inlaid in gold. Dark's beads are deep
  gunmetal and Dark's squares get a slate tint, so both stay visible on black. `textures.ts` paints the
  lacquer (cloudy depth plus metallic flecks), the gold inlay lines and compass stars, and
  a property map that makes the gold and flecks metallic while the lacquer stays satin. Nothing is downloaded, which beats even compressed (KTX2) image textures.
- *Input:* a click becomes a ray from the camera. Arrows are tested first, then the ray
  is intersected with the board plane and converted to a cell (`layout.worldToCell`). A
  press that moves more than a few pixels is a camera drag, not a click. Hover previews
  work as on the flat board.
- *Animation:* a placed bead drops in with a small bounce. A sow lifts the beads out of
  the origin cup, then the "hand" hops cell to cell, dropping one bead into each.

**Styling.** The interface around the board is a modern dark UI: a sticky top bar,
flat near-black cards with hairline borders, one typeface (Inter, self-hosted through
`@fontsource-variable/inter` so the CSP's `font-src 'self'` still holds) and gold as the
only accent. The board itself keeps its black lacquer, blue ring, brass and gold artwork. The top bar, panel,
toolbar, end banner and online cards use Tailwind CSS v4 utilities, with the palette
defined once as theme colours in `styles/main.css`. Repeated widgets (`card`, `btn`,
`btn-gold`, `btn-ghost`, `seg` segmented controls, `input`, `select`, `field-label`) are
defined there once, so every screen shares the same shapes. Small animations use Motion's `animateMini` (Web Animations API):
captured wells pop in the score card, the status line fades to new text, new log lines
slide in, the end banner springs in, and the 3D board cross-fades over the flat one.
Everything respects the system "reduce motion" setting.

**Name and wordmark.** The game's name, tagline and localStorage prefix live in
`src/brand.ts`, so a rename touches one file. The top bar shows the wordmark
(`ui/Wordmark.ts`): a small logomark (a blue felt cup in a gold ring holding one bead,
as on the entry ring) beside the name set in the UI typeface. Saved preferences
(mode, board style, current online game) are stored under `sown.*` keys by `platform/storage.ts`;
values a player saved under the old `five-wells.*` keys are moved over the first time they
are read, so nobody loses their settings after the rename.

### Performance

- **Lazy 3D:** Three.js is only reached through a dynamic `import()`, so it is a separate
  chunk fetched after the page is playable. The first paint loads the same small bundle
  as the flat board.
- **Tree-shaking:** only the Three.js classes used are imported by name, so Vite drops
  the rest (the 3D chunk is 160 KB gzipped, including our code).
- **Instancing:** every repeated object (56 cups, the beads, highlight rings, path dots)
  is one `InstancedMesh`, so a full board is about 25 draw calls.
- **Render on demand:** the 3D board draws a frame only when something changes (a move,
  a hover, a camera move or an animation frame). An idle board uses no GPU time.
- **AI:** typed arrays, a transposition table and killer moves (see above).

Measured on the production build (Chromium, desktop size; 3D measured with software
WebGL, so real GPUs are faster):

| | Before (flat SVG only) | After, Simple board | After, 3D board |
|---|---|---|---|
| JavaScript on first load (gzip) | 16.5 KB | 24.8 KB | 24.8 KB, then 160 KB in the background |
| CSS (gzip) | 3.7 KB | 8.1 KB | 8.1 KB |
| AI worker (raw) | 10.6 KB | 14.9 KB | 14.9 KB |
| Page `load` event | ~60 ms | ~70 ms | ~75 ms |
| 3D board ready (software WebGL) | — | — | ~3.6 s, flat board playable meanwhile |
| Main-thread work while idle, per 5 s | ~105 ms | ~2 ms | ~1 ms |
| JS heap | 2.1 MB | 1.8 MB | 5.3 MB |
| Hard AI: average depth in 1.5 s | 3.8 | 4.3 | 4.3 |

### Online play (`server/`, `src/online`, `src/ui/online`, `supabase/`)

**Backend: Supabase.** One hosted service provides accounts (Supabase Auth), a Postgres
database, server functions and live messaging, with a free tier to start and paid tiers
to grow into. The browser talks to it in three ways:

1. **Reads** (profiles, leaderboard, a game) go straight to the database through its REST
   API. Row-level security makes everything read-only for browsers: games and profiles are
   public to read, and a player may only change their own username.
2. **Changes** (create, join, move, resign, cancel) go to the `game` Edge Function. It
   checks the sign-in token, loads the game, **replays every move through the same rules
   engine** (`src/core`) and only then stores the new move. A modified browser therefore
   cannot make illegal moves, move out of turn, or fake a result.
3. **Live updates**: a database trigger broadcasts each changed game on a private Realtime
   channel `game:<id>`. Signed-in players may listen; nobody may send on these channels.

**Game data.** A `games` row holds the seats, status (`waiting`, `active`, `finished`,
`aborted`), its mode (`casual` or `ranked`), a short invite code, both clocks and the full
list of half-moves. The position is always
recomputed from the moves, so it can never disagree with the history. Each move request
carries `seq`, the number of moves the browser had seen; the database only appends if
that still matches, so two racing requests can never both land.

**Clocks.** Every game stores `clock_ms` (each player's remaining time, as of
`turn_started_at`) and `increment_ms`. The player to move is using up their time from
`turn_started_at` on, so both sides can work out the clocks without ticking anything on
the server. When a sow ends a turn, the `commit_game_change` SQL function takes the time
used off the mover's clock (using the database's own clock), adds the increment and starts
the other clock. The game function checks the mover's clock before every move (allowing 5
seconds for network delay) and refuses a late move as a loss on time; a `timeout` request
from either browser ends a game whose clock ran out. The time controls live in
`src/shared/turnClock.ts`.

**Ranked matches.** A `matches` row holds players A (creator) and B, the colour A plays in
game 1, the points (in half-points) and the result. Joining a ranked game starts its match
(`start_game`). When a ranked game ends, the game function works out what happens next in
TypeScript (`server/game/match.ts`: new score, and either the next game with colours
swapped and fresh clocks, or the match result) and `commit_game_change` applies it in the
same transaction as the final move, so a match can never be left between games. The
finished game's `next_game` points at the new one, and its live update tells both
browsers. The new game's `turn_started_at` is set `BETWEEN_GAMES_MS` (30 s,
`src/shared/match.ts`) in the future, so the clock (`timeLeft`) and the leave rule
(`presence.ts`) both wait for the break; a first move during the break moves it to now.

**Ratings.** Only ranked matches are rated. When a match is decided, the game function
works out player A's score from the margin (`matchScore` in `src/shared/rating.ts`) and
`commit_game_change` passes it to `rate_match`, which updates both players' Elo ratings,
each with their own K-factor (40 while provisional, 20 after 10 matches), keeps them at
or above 100, records both changes in `rating_history`, and updates win/loss/draw counts,
all in the same transaction. `rating.ts` holds the rules and constants; the SQL repeats
the K-factors and floor, so change both together. Casual games are unrated. Resigning a game
gives the opponent that game; conceding a match gives them the match.

**Leaving a game.** While a seated player uses the page, `ActivityWatcher` sends an
`active` request at most every 10 seconds, and the game function stores the time (by the
database's clock) in `game_activity`, a table of its own so the reports are not broadcast to
both players like changes to `games` are. A player to move counts as gone once the later of
their turn's start and their last report is more than 2 minutes and 15 seconds old (the extra
15 seconds covers the gap between reports and network delay, so nobody is counted as gone
sooner than 2 minutes after last touching the page; `src/shared/presence.ts`). Once a turn has
run that long, the opponent's browser sends `abandon` every 10 seconds; the server checks the
stored activity, refuses while the player is still there, and otherwise ends the game with
the reason `abandon`. In a ranked match it passes the leaver as the player conceding the
match, so `commit_game_change` ends and rates the whole match in the same transaction.
Browsers cannot read or write `game_activity`.

**Rematches.** A rematch offer is a waiting game with no invite code that only its `invited`
player may join. `offer_rematch` creates it and sets the finished game's `rematch_game` in one
transaction; that update is broadcast on the finished game's channel, which both players'
screens are still following, and `isNewer` treats it as a new snapshot. A finished game gets
at most one rematch, so if both players ask at once the second request accepts the first
(`server/game/rematch.ts`). Accepting joins the game through `start_game`, so a ranked
rematch starts a new match; declining or withdrawing cancels it. The finished game's card
follows the offer live and takes the player who offered it into the game once it starts.

**Reviewing finished games.** The lobby reads the player's finished games and groups them
into casual games and whole matches (`src/ui/online/history.ts`). Stepping through a finished
game only changes which prefix of its moves the board is given (`showOnlineGame`): stepping
forward animates the next move, stepping back reloads the position.

**Matchmaking.** A player who presses *Find opponent* gets a row in the `match_queue` table
(one row per account, so one place each): game type, rating when they started, when they
started and when they last checked in. Their browser sends `seek` every 5 seconds; each one
refreshes `seen_at` (the heartbeat) and runs a pairing attempt in the game function
(`server/game/matchmaking.ts`). The rules of who fits whom are pure functions shared with
the browser (`src/shared/matchmaking.ts`): the ranked range starts at 100 points and widens
by 50 every 5 seconds, anyone after 60 seconds; both players must be inside each other's
range; the closest rating wins, then the longest wait. Casual is first come, first served.
Players not heard from for 15 seconds are skipped and start a fresh wait when they return.

Pairing is one SQL function, `pair_from_queue`: it locks both queue rows (in a fixed order,
so it cannot deadlock), checks both players are still waiting, creates the game already
active (and for ranked its match, player A being whoever waited longer, with the colours the
server drew), removes the caller's row and marks the other row with the game. Two requests
racing for the same player cannot both win, and a lost race just waits for the next check-in.
The caller gets the game in the reply. The other player hears at once: a trigger broadcasts
`matched` on their private Realtime channel `queue:<account id>` (only that account may
listen), and their browser's next `seek` collects the game. A cancel that arrives just after a
pairing returns the game, so nobody is left in a game they think they cancelled. Closing the
tab sends a `keepalive` cancel. Browsers cannot read or write the queue or call its functions.
Abandoned rows are deleted as others join, and the table never holds more than one row per
account. Everything runs on demand inside requests, so it needs no scheduled jobs and works
on Supabase's free plan.

**In the browser.** `OnlineCoordinator` owns the session and the current game; the
`GameController` just shows the moves it is given. Your own move is drawn at once and sent
in the background (in order, so a sow never overtakes its placement). Opponent moves that
arrive are animated. Updates can arrive out of order (reply vs broadcast), so older
snapshots are ignored, and if the server refuses a move the board reloads from the
server's copy. supabase-js is loaded only when Online is chosen.

**Password reset.** Supabase Auth does the security-sensitive part. *Forgot your
password?* calls `resetPasswordForEmail` with the Turnstile token and this page's address
(without its query string) as the return address; Supabase emails a one-time link and
answers the same whether or not the address has an account, so the form can't be used to
find out who plays here. The link goes to Supabase, which checks it and sends the browser
back to the game with a short-lived session in the address fragment (`type=recovery`).
`src/online/authRedirect.ts` spots that before supabase-js loads, so the page opens online
play at once; supabase-js then turns it into a session and reports `PASSWORD_RECOVERY`.
While that flag is up the coordinator shows only the *choose a new password* form, and
`updateUser({ password })` saves it. An expired or reused link comes back as an error in
the address, which is explained in plain words and then removed from the address bar.
Supabase limits how often one address can ask (once a minute) and how many emails the
project sends per hour.

**Google sign-in.** Also run by Supabase Auth. When the lobby connects it reads the
project's public auth settings (`/auth/v1/settings`), and shows **Continue with Google**
only if Google is turned on there, so no extra build setting is needed.
`signInWithOAuth` sends the page to Supabase, which sends it on to Google; after the player
picks their Google account, Google returns to Supabase, which returns to the game with a
session in the address, exactly like an email link. The first Google sign-in creates the
account and, through the same database trigger as email sign-ups, a profile named
`player_` plus 8 characters of the account id. An account whose provider isn't email and
whose metadata has no `username` (`authUserOf` in `backend.ts`) is shown only the
*choose your username* form until it saves one; the name is written to the profile and to
the account's metadata, so it is asked once. If a Google account uses the same verified
email as an existing account, Supabase links the two. Turnstile doesn't apply here: Google
does its own bot checks.

**Sharing the rules engine.** `scripts/build-functions.mjs` bundles `server/functions/game.ts`
together with `src/core` and supabase-js into one file for Supabase's Deno runtime, so the
server and the browser run the identical rules.

**Scaling.** The server function holds no state between requests, so Supabase can run as
many copies as needed. Each move is one small indexed update; broadcasts fan out per game
rather than per table; reads are indexed (invite code, each player's games, the
leaderboard). Growing from hobby to thousands of players is a matter of moving to a paid
Supabase plan and, for sign-up emails, adding your own email provider. See
[Supabase pricing](https://supabase.com/pricing) for current limits.

### Protection (Cloudflare and rate limits)

Three layers keep bots and floods away from the game, each enforced on a server, so a
modified browser cannot switch them off.

1. **Hosting on Cloudflare Pages.** The site is served from Cloudflare's global network,
   which absorbs denial-of-service floods for free and caches the game's files close to
   every player. `deploy/headers.ts` writes a `_headers` file into each build, and
   Cloudflare sends these headers with every page:
   - a **Content Security Policy** that lets the page load scripts only from itself,
     Cloudflare Turnstile and Cloudflare Web Analytics, and connect only to itself, this
     build's Supabase project (its https API and wss live-update socket) and Web
     Analytics' beacon. Web Analytics (visitor stats, no cookies) is added to the page by
     Cloudflare itself; see it under *Analytics & Logs > Web Analytics* in the dashboard. An injected script, a hijacked
     third-party file or an attempt to send data elsewhere is refused by the browser;
   - `X-Frame-Options: DENY` and `frame-ancestors 'none'` (no clickjacking in a frame),
     HSTS (always https), `nosniff`, a strict referrer policy, and a permissions policy
     that turns off camera, microphone, location and payments;
   - long-term caching for the hashed files in `assets/`.
2. **Cloudflare Turnstile on sign-in, sign-up and password reset emails.** The form shows Cloudflare's "are you
   human?" check (usually invisible work, at most one click). Its one-time token goes to
   Supabase Auth with the request, and Supabase checks it with Cloudflare before creating
   an account or trying a password. That stops scripts from mass-creating accounts (which
   would flood the leaderboard), from guessing passwords, and from using the reset form
   to send floods of email. Each token works once, so the
   check restarts after every attempt; the submit button is off until a fresh token is
   held. `src/online/turnstile.ts` loads Cloudflare's script only when the form is shown.
3. **Per-account rate limits on the game server.** After the sign-in check, the `game`
   function counts each account's requests in the database (`server/game/rateLimit.ts`):

   | Budget | Limit per account |
   |---|---|
   | Any request | 120 per minute |
   | New games | 20 per 10 minutes |
   | Join attempts (each tries an invite code) | 30 per 10 minutes |
   | Matchmaking (looking for an opponent, or cancelling) | 30 per minute |

   A person playing at full speed uses a small part of this (a turn is two requests). Over
   a limit, the function answers HTTP 429 with a plain message and `Retry-After`. Counters
   live in the `rate_limits` table, one row per account and budget, updated by one atomic
   upsert in the `hit_rate_limit` SQL function, so every copy of the function agrees and
   the table never grows past (accounts x 4) rows. Browsers cannot read the table or call
   the function. Malformed requests count too.

Supabase Auth adds its own per-IP limits on sign-ups, sign-ins and emails.

### Online play: setup

**Hosted (production).** One-time steps for the repository owner:

1. Create a Supabase project. Note its **project ref** (the `xxxx` in
   `https://xxxx.supabase.co`) and the database password you chose.
2. In Supabase, open *Account > Access Tokens* and create a token for GitHub Actions.
3. In Supabase *Authentication > URL Configuration*, set **Site URL** to the game's address
   (`https://wellssown.com`) and add `https://wellssown.com/**`, `https://www.wellssown.com/**`
   and `https://sown-7ih.pages.dev/**` under **Redirect URLs** (password reset and
   confirmation links may only return to listed addresses).
   Then set up an email provider (next section): Supabase's built-in sender only
   delivers to members of your Supabase team, two emails an hour, so password reset
   emails would not reach players without it. Until it is set up, keep **Confirm email**
   off under *Authentication > Sign In / Providers > Email*.
4. In GitHub, *Settings > Secrets and variables > Actions*, add:
   - Variables: `SUPABASE_PROJECT_REF` (the ref), `VITE_SUPABASE_URL`
     (`https://<ref>.supabase.co`), `VITE_SUPABASE_ANON_KEY` (*Project Settings > API Keys*,
     the **publishable** or **anon** key, which is safe to publish).
   - Secrets: `SUPABASE_ACCESS_TOKEN` (step 2) and `SUPABASE_DB_PASSWORD` (step 1).
     Never put the service-role / secret key anywhere in the site or the repository.
5. Push to `main` (or re-run the *Deploy* workflow). It applies the migrations, deploys
   the `game` function, then builds the site with online play turned on.

**Email provider (needed for password reset).** Supabase sends account emails through any
SMTP service. [Resend](https://resend.com) is a good fit: its free plan sends 100 emails a
day (3,000 a month), and Supabase has a ready-made integration. Resend only sends to other
people's inboxes from a domain you own, so this needs a domain (for example one bought on
Cloudflare, which can also become the game's address).

1. Sign up at resend.com. Under **Domains > Add domain**, add the domain (a subdomain such
   as `mail.example.com` keeps it separate) and add the DNS records it lists. On
   Cloudflare, Resend can add them for you. Wait until the domain shows **Verified**.
2. Under **API Keys > Create API key**, choose **Sending access** for that domain and copy
   the key (it is shown once).
3. In Supabase, *Authentication > Emails > SMTP Settings*, turn on **Enable custom SMTP**:
   sender email `no-reply@<your domain>`, sender name `Sown`, host `smtp.resend.com`,
   port `465`, username `resend`, password = the API key. Save.
4. Supabase then allows 30 emails an hour (*Authentication > Rate Limits*), which is plenty
   to start; Resend's free plan stops at 100 a day.
5. Optional: under *Authentication > Emails > Templates*, edit **Reset Password** to say
   "Sown" (keep the `{{ .ConfirmationURL }}` link).

**Local development.** Needs Docker.

```bash
npm run build:functions        # bundle the server function
npx supabase start             # local Postgres, Auth, Realtime and functions
cp .env.example .env.local     # then paste the publishable key that `start` printed
npm run dev
```

Accounts created locally need no email confirmation. With the stack and `npm run dev` running:

- Online integration tests (real database, auth, realtime and server function):
  `SUPABASE_TEST_URL=http://127.0.0.1:54321 SUPABASE_TEST_ANON_KEY=<key> SUPABASE_TEST_SERVICE_KEY=<secret key>
  SUPABASE_TEST_MAILPIT_URL=http://127.0.0.1:54324 npx vitest run tests/online`. Emails the
  local stack sends never leave your machine; they land in its inbox (Mailpit) at
  http://127.0.0.1:54324, where the password reset tests read them.
- End-to-end tests through the real UI (a ranked match between two browsers, a password
  reset, and Google sign-in up to Google's page): `npm run test:e2e` (the Google test also
  needs `SUPABASE_TEST_SERVICE_KEY`)

Both also run automatically on every pull request (`.github/workflows/test.yml`), against a
fresh local Supabase stack. In CI the integration test is required, so it fails instead of
skipping if the stack's settings are missing. Nothing in these tests is mocked.

### Google sign-in: setup

One-time steps for the repository owner. Until they are done the Google button simply
doesn't appear. Google's console is at https://console.cloud.google.com.

1. Create a Google Cloud project (top bar > project picker > **New project**, e.g. "Sown").
2. Open **Google Auth Platform** (search for it in the top bar) and click **Get started**:
   app name `Sown`, your support email, audience **External**, your contact email. Finish.
3. **Data Access > Add or remove scopes**: tick `openid`, `.../auth/userinfo.email` and
   `.../auth/userinfo.profile`. Save. (These are not "sensitive" scopes, so no Google
   review is needed for them.)
4. **Audience > Publish app**, so anyone with a Google account can sign in (while it is
   "Testing", only the test users you list can).
5. **Clients > Create client**: type **Web application**, name `Sown web`.
   - **Authorized JavaScript origins**: `https://wellssown.com`, `https://www.wellssown.com`
     and `https://sown-7ih.pages.dev`.
   - **Authorized redirect URIs**: `https://nsbgnsejongnvenuugcr.supabase.co/auth/v1/callback`
     (the callback URL that Supabase's Google page shows).
   Create, then copy the **Client ID** and **Client secret**.
6. In Supabase, *Authentication > Sign In / Providers > Google*: turn it on, paste the
   Client ID and Client secret, save.
7. Optional: **Branding** in Google's console adds a logo and links to your home page and
   privacy policy on the consent screen. Google reviews branding, which takes a few days;
   sign-in works meanwhile (the screen shows the Supabase project address instead).

No GitHub variable or redeploy is needed: the game asks Supabase which sign-in methods are
on. The local stack (`supabase/config.jsonc`) has Google on with a placeholder client, so
the tests can check everything up to Google's own page; a real Google sign-in needs real
credentials.

### Cloudflare: setup

One-time steps for the repository owner. Until steps 4 and 5 are done the site keeps
deploying to GitHub Pages, and until steps 1 to 3 are done sign-in has no human check.

1. Create a free Cloudflare account. In the dashboard open **Turnstile > Add widget**:
   name it "Sown", add the hostnames the game is served from (`wellssown.com`,
   `www.wellssown.com`, `sown-7ih.pages.dev`, and `localhost` for development), choose
   **Managed** mode, and create it. Note the **site key** and the **secret key**.
2. In Supabase, open *Authentication > Attack Protection* (Bot and Abuse Protection), turn
   on **Enable CAPTCHA protection**, choose **Turnstile**, paste the **secret key** and save.
   Do this together with step 3: from this moment every sign-in must carry a token.
3. In GitHub, *Settings > Secrets and variables > Actions*, add the variable
   `VITE_TURNSTILE_SITE_KEY` (the **site key**, which is public).
4. In Cloudflare, *My Profile > API Tokens > Create Token > Custom token*, with the single
   permission **Account > Cloudflare Pages > Edit**. Copy your **Account ID** from the
   dashboard's account home (right-hand side, or the URL).
5. In GitHub add the secret `CLOUDFLARE_API_TOKEN` and the variable `CLOUDFLARE_ACCOUNT_ID`
   (optional: `CLOUDFLARE_PAGES_PROJECT`, default `sown`).
6. Re-run the *Deploy* workflow. The first run creates the Pages project; the job shows
   the address (`https://sown.pages.dev`, or a suffixed name if that one is taken).
7. In Supabase *Authentication > URL Configuration*, set **Site URL** to the new address
   and add it under **Redirect URLs**, so confirmation emails link to the right place.

With the domain on Cloudflare, its dashboard also offers WAF and rate-limiting rules in
front of the whole site.

### Domain: wellssown.com

The game's home is `https://wellssown.com` (registered with Cloudflare Registrar). The
Pages address `https://sown-7ih.pages.dev` keeps serving the same site, so links to it
still work. In the repository the address appears in:

- `index.html`: the canonical link, so search engines list `wellssown.com` and not the
  `pages.dev` copy.
- `.github/workflows/deploy.yml`: `SITE_URL` is where the old GitHub Pages address forwards
  to. It is the repository variable `SITE_URL` when set, otherwise `https://wellssown.com`.
- `supabase/config.jsonc`: the local stack's allowed return addresses, kept in step with
  the hosted project.

Nothing else needs it: the security headers only allow `'self'`, and sign-in links return
to whatever address the player is on. Signed-in sessions and saved settings belong to one
address, so a player who moves from `pages.dev` to `wellssown.com` signs in once more.

One-time steps for the repository owner, all in dashboards:

1. Cloudflare, *Workers & Pages > sown > Custom domains > Set up a custom domain*: add
   `wellssown.com`, then again for `www.wellssown.com`. Because the domain's DNS is on
   Cloudflare, the records and certificate are created for you; wait until both show
   **Active**.
2. Cloudflare, *wellssown.com > Rules > Redirect Rules > Create rule > Templates >
   Redirect from WWW to Root*, status 301, preserve query string. One address means one
   sign-in and one set of saved settings for each player.
3. Supabase *Authentication > URL Configuration*: **Site URL** `https://wellssown.com`;
   **Redirect URLs** `https://wellssown.com/**`, `https://www.wellssown.com/**`, keeping
   `https://sown-7ih.pages.dev/**`.
4. Google Cloud console, *Google Auth Platform > Clients > Sown web*: add
   `https://wellssown.com` and `https://www.wellssown.com` to **Authorized JavaScript
   origins** (keep the `pages.dev` one; the redirect URI stays the Supabase callback).
   Optional: under *Branding*, set the home page to `https://wellssown.com` and add
   `wellssown.com` as an authorized domain.
5. Cloudflare, *Turnstile > Sown > Settings > Hostname management*: add `wellssown.com`
   and `www.wellssown.com`.

**Local development with Turnstile.** Leave `VITE_TURNSTILE_SITE_KEY` empty to skip the
check (the local Supabase stack has captcha off). To see the widget locally, use
Cloudflare's test site key `1x00000000000000000000AA`, which always passes.

## Status and next steps

This is a playtesting build. Ideas for later:

- Keyboard shortcuts for choosing a sow direction
- Export the 3D board model (STL/3MF) as a starting point for the printable board
- Saving and loading games, or sharing a position as text
- A stronger AI (Monte Carlo tree search or a learned evaluation)
- Online: spectating
- Online: sign in with GitHub or Apple
