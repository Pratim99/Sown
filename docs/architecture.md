# How Sown's code is laid out

Sown is one TypeScript codebase that runs in three places: the browser (the website
and the mobile app), the `game` server function on Supabase (Deno), and the trainer
for the computer opponent (Node). Each folder has one job, listed below with what it
may import. Lint and the type checker enforce the boundary around the server's code,
so a wrong import fails CI instead of breaking the server at runtime.

Two rules matter most. `src/core` and `src/shared` import nothing outside themselves,
because the server runs them. The server imports only those two from `src/`.
Among the browser-only folders, `src/ui` sits on top: only the entry point (`src/main.ts`) imports it.

| Folder | What lives there | May import |
|---|---|---|
| `src/core/` | The rules engine: board, moves, scoring. Pure functions, no DOM. | nothing else |
| `src/shared/` | Online rules that the browser and the server both run: game rows and requests, matches, ratings, clocks, matchmaking, presence, and the database types. | `src/core` |
| `src/game/` | The local game without the page: turn history and Undo, the move log text, settings, reward counting, online sync planning. | `src/core`, `src/shared`, types from `src/ai` |
| `src/ai/` | The computer opponent (search, evaluation, the Web Worker). | `src/core` |
| `src/online/` | Browser-side online code: the Supabase client (`backend.ts`), sign-in, Turnstile, leaderboard and season maths. | `src/shared`, `src/core`, `src/platform`, `src/cosmetics/catalog`, types from `src/ai` |
| `src/cosmetics/` | The rewards catalogue and progress. | `src/shared`, `src/online`, `src/platform`, types from `src/ai` |
| `src/platform/` | Website vs app: saved preferences, the service worker, the phone shell, app identity. | `src/brand.ts` |
| `src/ui/` | Everything on screen. | anything under `src/` |
| `server/` | The `game` Edge Function: the authority on moves, clocks, matches and ratings. | `src/shared`, `src/core` |
| `supabase/migrations/` | The database: tables, security rules, and the SQL functions that change ratings and rewards. | - |
| `deploy/`, `scripts/` | Build-time helpers (headers, the redirect page, the service worker cache name, bundling). | - |
| `training/` | Self-play training for the Hard bot. | `src/core`, `src/ai` |

## How the rules are enforced

- **`server/tsconfig.json`** type-checks the server and everything it imports without
  browser types, so `document` or `window` in `src/shared` or `src/core` fails
  `npm run typecheck`.
- **`.oxlintrc.json`** forbids imports from `src/core` and `src/shared` into browser-only
  folders, Supabase, Capacitor or Three.js. It also stops `server/` importing anything
  in `src/` except `src/core` and `src/shared`, keeps the other browser-only
  folders from importing `src/ui`, and rejects import cycles anywhere.
- **`scripts/check-comments.mjs`** fails if a function or method has no comment saying
  what it does.
- **Coverage floors** (`COVERAGE_FLOORS` in `vite.config.ts`) stop a logic folder's test
  coverage from slipping.

## Where new code goes

- A rule the server must check (a new game mode, a clock change): `src/shared/`, with
  its tests in `tests/online/`. The server and the browser then use the same function.
- Game logic for the screen (what Undo does, what the log says, when a move
  counts): a pure module in `src/game/`, with tests in `tests/game.test.ts`.
  Controllers in `src/ui/` should only wire events to those modules and draw.
- Anything that talks to Supabase from the browser: `src/online/backend.ts`, behind
  the `OnlineBackend` interface, so the UI can be tested with a fake backend.
- A rule that also lives in SQL (ratings, cosmetics unlocks): change both places, and
  keep the parity test (`ratingParity.integration.test.ts`, `cosmetics.test.ts`) passing.
- A new database change: a new file in `supabase/migrations/` with a timestamp no other
  branch uses (`tests/deploy/migrations.test.ts` checks this), and its grants in a
  matching `*_grants.sql` file. Then run `npm run db:types` and commit the updated
  `src/shared/database.types.ts`; CI fails if you forget.
- Reading rows: every Supabase client is typed `SupabaseClient<AppDatabase>`
  (`src/shared/database.ts`). Turn a row into the app's type with `fromRow<T>(row)`,
  which fails the type check if a column is renamed or missing from the select list.
  Write select lists as one string literal so supabase-js can read them. An SQL
  argument that accepts NULL on purpose goes in `NullableFunctionArgs` there.
