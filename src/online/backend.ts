/**
 * The browser's connection to the online backend: accounts, profiles and
 * the leaderboard, game requests, and live game updates.
 *
 * The UI talks only to the OnlineBackend interface. The Supabase
 * implementation below is created with a dynamic import, so supabase-js
 * (about 50 KB gzipped) is downloaded only when a player opens online play.
 */
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { fromRow, type AppDatabase } from '../shared/database';
import { authReturnUrl, readAuthRedirect, type AuthRedirect } from './authRedirect';
import type { OnlineConfig } from './config';
import { currentPlatform, type Platform } from '../platform/app';
import { nativeIdToken, nativeSignOut, type NativeProvider } from './nativeSignIn';
import type { GameMode, OnlineMatch } from '../shared/match';
import type { SeekStatus } from '../shared/matchmaking';
import type { GameErrorCode, GameRequest, GameResponse, OnlineGame, Profile } from '../shared/protocol';
import type { Gain, PlayerStats } from './leaderboards';
import { emptyStats, type CosmeticKind, type RewardStats, type StatKey } from '../cosmetics/catalog';
import type { AiLevel } from '../ai/client';
import { LEADERBOARD_MIN_MATCHES } from '../shared/rating';
import type { Trophy } from './seasons';

/** The reply to a matchmaking request: the game once paired, or the search's status (null: not searching). */
export type SeekReply = { game: OnlineGame } | { seeking: SeekStatus | null };

/** The signed-in account. */
export interface AuthUser {
  id: string;
  email: string | null;
  /**
   * True for an account made through Google that has not chosen a username
   * yet. Its profile starts with a placeholder ("player_1a2b3c4d"); the
   * player's Google name is never published without asking.
   */
  needsUsername: boolean;
}

/**
 * The sign-in methods offered besides email and password: those turned on
 * in the Supabase project that also work where the game is running.
 */
export interface AuthProviders {
  google: boolean;
  apple: boolean;
}

/** The project's public auth settings that matter here (GET /auth/v1/settings). */
export interface AuthSettings {
  external?: { google?: unknown; apple?: unknown };
}

/**
 * Which providers to offer on `platform`, given the project's auth settings
 * and the build's Google client IDs.
 * - Website: whatever the project has on (both use OAuth redirects).
 * - iOS app: Google needs both the web and iOS client IDs; Apple is native.
 * - Android app: Google needs the web client ID. Sign in with Apple on
 *   Android would need a web redirect flow, and Apple's rule only covers
 *   iOS, so it is not offered there.
 */
export function offeredProviders(settings: AuthSettings, platform: Platform, config: Pick<OnlineConfig, 'googleClientIds'>): AuthProviders {
  const google = settings.external?.google === true;
  const apple = settings.external?.apple === true;
  const ids = config.googleClientIds;
  switch (platform) {
    case 'web':
      return { google, apple };
    case 'ios':
      return { google: google && Boolean(ids?.web && ids.ios), apple };
    case 'android':
      return { google: google && Boolean(ids?.web), apple: false };
  }
}

/** Builds the AuthUser for a session's user, or null when signed out. */
export function authUserOf(session: Pick<Session, 'user'> | null): AuthUser | null {
  const user = session?.user;
  if (!user) return null;
  const provider = (user.app_metadata as { provider?: unknown } | undefined)?.provider;
  const username = (user.user_metadata as { username?: unknown } | undefined)?.username;
  return {
    id: user.id,
    email: user.email ?? null,
    needsUsername: provider !== undefined && provider !== 'email' && typeof username !== 'string',
  };
}

/** A failed online request, with a message fit to show the player. */
export class OnlineError extends Error {
  /** Creates an error; `code` is the server's error code or 'network'. */
  constructor(readonly code: GameErrorCode | 'network' | 'auth', message: string) {
    super(message);
    this.name = 'OnlineError';
  }
}

/** Everything the UI needs from the online service. */
export interface OnlineBackend {
  /** The signed-in user, or null. */
  user(): AuthUser | null;
  /** Calls `listener` whenever the user signs in or out. Returns an unsubscribe function. */
  onAuthChange(listener: (user: AuthUser | null) => void): () => void;
  /**
   * Creates an account. Resolves to true if the player must confirm their
   * email before signing in. `captchaToken` is the Turnstile token, required
   * when the project has bot protection turned on.
   */
  signUp(email: string, password: string, username: string, captchaToken?: string): Promise<boolean>;
  /** Signs in with email and password (plus the Turnstile token when bot protection is on). */
  signIn(email: string, password: string, captchaToken?: string): Promise<void>;
  /** Signs out on this device. */
  signOut(): Promise<void>;
  /** Which other sign-in methods (Google, Apple) can be offered here. Never rejects: on failure, none. */
  providers(): Promise<AuthProviders>;
  /**
   * Signs in with Google (a new account is created on first use). On the
   * website this leaves for Google's page, which sends the player back here
   * signed in; in the app it opens the phone's sign-in sheet and resolves
   * once signed in. Rejects with SignInCancelled if the player closes the sheet.
   */
  signInWithGoogle(): Promise<void>;
  /** Signs in with Apple, the same way as signInWithGoogle. */
  signInWithApple(): Promise<void>;
  /**
   * Deletes the signed-in player's account for good: profile, rating and
   * history go with it, and they are signed out. Games they played stay in
   * their opponents' history with an empty seat.
   */
  deleteAccount(): Promise<void>;
  /**
   * Sets the signed-in player's username and records that they chose it
   * (ends `needsUsername`). Rejects with 'conflict' when the name is taken.
   */
  chooseUsername(username: string): Promise<void>;
  /**
   * Emails a password reset link to `email` (plus the Turnstile token when
   * bot protection is on). Resolves the same way whether or not an account
   * uses that address, so nobody can probe which emails are registered.
   */
  requestPasswordReset(email: string, captchaToken?: string): Promise<void>;
  /**
   * True while the player arrived from a password reset link and has not
   * chosen a new password yet. The link signs them in; the UI must then ask
   * for the new password before anything else.
   */
  inPasswordRecovery(): boolean;
  /** Sets a new password for the signed-in player and ends password recovery. */
  updatePassword(password: string): Promise<void>;
  /**
   * The explanation for an email link that failed (expired or already used),
   * if the page was opened from one. Returned once, then cleared.
   */
  takeLinkError(): string | null;
  /** Loads profiles by account id (unknown ids are skipped). */
  profiles(ids: string[]): Promise<Profile[]>;
  /** Changes the signed-in player's username. */
  rename(username: string): Promise<void>;
  /**
   * The top players with at least LEADERBOARD_MIN_MATCHES rated matches,
   * ordered by rating (default) or by matches won.
   */
  leaderboard(limit: number, order?: LeaderboardOrder): Promise<Profile[]>;
  /**
   * How many listed players (at least LEADERBOARD_MIN_MATCHES rated matches)
   * are rated strictly higher than `rating`; a player's rank is this plus one.
   */
  playersRatedAbove(rating: number): Promise<number>;
  /**
   * Rating gained from `from` to `to` by players with at least `minMatches`
   * rated matches in that time, best first, at most `limit` (up to 200).
   */
  ratingGains(from: Date, to: Date, minMatches: number, limit: number): Promise<Gain[]>;
  /** Trophies the given players won in finished seasons, newest season first. */
  seasonTrophies(ids: string[]): Promise<Trophy[]>;
  /** Stats (win streaks) of the given players; players with no rated match yet have no row. */
  playerStats(ids: string[]): Promise<PlayerStats[]>;
  /** The longest current ranked win streaks, longest first (players on a streak only). */
  topStreaks(limit: number): Promise<PlayerStats[]>;
  /**
   * The signed-in player's unfinished games, most recently active first,
   * including rematch offers made to them.
   */
  myOpenGames(limit: number): Promise<OnlineGame[]>;
  /** The signed-in player's finished games, most recently ended first. */
  myFinishedGames(limit: number): Promise<OnlineGame[]>;
  /** The games of ranked match `matchId` played so far, in order. */
  matchGames(matchId: string): Promise<OnlineGame[]>;
  /** Loads ranked matches by id (unknown ids are skipped). */
  getMatches(ids: string[]): Promise<OnlineMatch[]>;
  /** The signed-in player's reward counters and unlocked items (see supabase/migrations/*_cosmetics.sql). */
  myRewards(): Promise<RewardsSnapshot>;
  /** Reports a finished game against the computer; resolves to the ids of items it unlocked. */
  recordBotGame(level: AiLevel, won: boolean): Promise<string[]>;
  /** Adds progress made as a guest on this device (once per account); resolves to the ids of items it unlocked. */
  mergeGuestProgress(progress: GuestProgress): Promise<string[]>;
  /** Shows an owned item as the signed-in player's flair or title, or clears the slot with null. */
  equip(kind: CosmeticKind, itemId: string | null): Promise<void>;
  /** Marks every unlock of the signed-in player as seen, after the browser has shown them. */
  markRewardsSeen(): Promise<void>;
  /** Loads one game, or null. */
  getGame(id: string): Promise<OnlineGame | null>;
  /** Loads one ranked match (score, players, result), or null. */
  getMatch(id: string): Promise<OnlineMatch | null>;
  /** Sends a request to the game server function and returns the updated game. */
  send(req: GameRequest): Promise<OnlineGame>;
  /**
   * Looks for an opponent (or, while already looking, checks in and tries
   * again). Resolves to the game once paired, otherwise to the search's status.
   */
  seek(mode: GameMode): Promise<SeekReply>;
  /** Stops looking for an opponent; resolves to the game if a pairing got there first. */
  unseek(): Promise<SeekReply>;
  /**
   * Stops looking for an opponent as the page closes: the request is sent in
   * the background and outlives the page. Best effort; the server also drops
   * players who stop checking in.
   */
  unseekOnExit(): void;
  /**
   * Calls `onMatched` with the game's id as soon as another player's request
   * pairs the signed-in player. Returns a function that stops listening.
   */
  watchQueue(onMatched: (gameId: string) => void): () => void;
  /**
   * Streams updates of one game to `onGame`: the current row as soon as the
   * live channel is connected (and again after every reconnect), then every
   * change. Returns a function that stops watching.
   */
  watch(gameId: string, onGame: (game: OnlineGame) => void): () => void;
}

/** Friendly messages for the Supabase Auth error codes a player can run into. */
const AUTH_MESSAGES: Record<string, string> = {
  // The Turnstile token was missing, already used or invalid.
  captcha_failed: 'The "are you human?" check failed or expired. Please complete it and try again.',
  // The project's hourly email allowance is used up (very low without a custom email provider),
  // or this address asked for another email too soon (the server's message then names the wait).
  over_email_send_rate_limit: 'Too many emails have been sent recently. Please try again later.',
  // The same address asked for another email within a minute.
  over_request_rate_limit: 'Too many attempts. Please wait a minute and try again.',
  // A new password equal to the old one.
  same_password: 'That is already your password. Please choose a different one.',
  weak_password: 'That password is too weak. Please use at least 8 characters.',
};

/** A player's reward counters and unlocked items, as read from the database. */
export interface RewardsSnapshot {
  stats: RewardStats;
  /** Unlocked item ids, each with whether its "Unlocked!" card has been shown. */
  unlocks: Map<string, { seen: boolean }>;
}

/** Computer games finished as a guest on this device (see cosmetics/guestProgress). */
export interface GuestProgress {
  games: number;
  easy: number;
  medium: number;
  hard: number;
}

/** The player_stats columns the reward milestones read (STATS_COLUMNS are the leaderboard's). */
const REWARD_STAT_COLUMNS: readonly StatKey[] = Object.keys(emptyStats()) as StatKey[];

/** The orders the leaderboard can be read in. */
export type LeaderboardOrder = 'rating' | 'wins';

/** Turns a Supabase auth error into an OnlineError with a friendly message. */
export function authError(err: { message: string; code?: string } | null): void {
  if (!err) return;
  // "For security purposes, you can only request this after 42 seconds." is already clear.
  const precise = /after \d+ seconds?/.test(err.message);
  const friendly = err.code && !precise ? AUTH_MESSAGES[err.code] : undefined;
  throw new OnlineError('auth', friendly ?? (err.message || 'Sign-in failed.'));
}

/** Throws an OnlineError for a failed database read. */
function readError(err: { message: string } | null): void {
  if (err) throw new OnlineError('network', `Could not reach the server (${err.message}).`);
}

/** The one backend of this page, once loadBackend has been called. */
let shared: Promise<OnlineBackend> | null = null;

/**
 * The page's OnlineBackend, created on first call and shared after that.
 * Online play and the Leaderboards tab both use it, so the page holds one
 * Supabase client (two would fight over the saved session). A failed load
 * is forgotten, so the next call tries again.
 */
export function loadBackend(config: OnlineConfig): Promise<OnlineBackend> {
  shared ??= createSupabaseBackend(config).catch((err: unknown) => {
    shared = null;
    throw err;
  });
  return shared;
}

/** Creates the Supabase-backed OnlineBackend (loads supabase-js on first use). Prefer loadBackend. */
export async function createSupabaseBackend(config: OnlineConfig): Promise<OnlineBackend> {
  // Read the email-link result before supabase-js consumes the address.
  const redirect = typeof location === 'undefined' ? null : readAuthRedirect(location.href);
  const { createClient } = await import('@supabase/supabase-js');
  const client: SupabaseClient<AppDatabase> = createClient<AppDatabase>(config.url, config.anonKey, {
    auth: { persistSession: typeof localStorage !== 'undefined', autoRefreshToken: true, detectSessionInUrl: true },
  });
  const backend = new SupabaseBackend(client, config, redirect);
  await backend.ready;
  return backend;
}

/**
 * The columns of `games` a browser may read: every column except the private
 * invite code (the database refuses `select *` on games from browsers).
 */
// One string literal (not joined with +) so supabase-js can read the column
// list at compile time and type the rows it returns.
const GAME_COLUMNS = 'id, status, dark, light, created_by, moves, move_count, to_move, turn_started_at, mode, clock_ms, increment_ms, match_id, match_game, next_game, rematch_of, rematch_game, invited, result, rating_delta, created_at, updated_at';

/** A game as a browser reads it: every column but the private invite code. */
type GameRow = Omit<OnlineGame, 'code'>;

/** The player_stats columns the browser reads. */
const STATS_COLUMNS = 'player_id, current_streak, best_streak';

/** OnlineBackend over a Supabase project (auth, PostgREST, Edge Function, Realtime). */
class SupabaseBackend implements OnlineBackend {
  private current: AuthUser | null = null;
  /** How the current session signed in ("email", "google", "apple"), or null when signed out. */
  private provider: string | null = null;
  private accessToken: string | null = null;
  private readonly listeners = new Set<(user: AuthUser | null) => void>();
  /** True from a password reset link's sign-in until a new password is saved (or sign-out). */
  private recovering = false;
  /** Why the email link this page was opened from failed, until the UI takes it. */
  private linkError: string | null;
  /** Resolves once the stored session (if any) has been restored. */
  readonly ready: Promise<void>;

  /**
   * Wraps `client`; restores any saved session and follows sign-in changes.
   * `redirect` is the email-link result read from the page address: after a
   * reset link, `ready` waits for supabase-js to confirm the recovery sign-in
   * (or to fail it), so the first screen shown is already the right one.
   */
  constructor(private readonly client: SupabaseClient<AppDatabase>, private readonly config: OnlineConfig, redirect: AuthRedirect | null) {
    this.linkError = redirect?.kind === 'error' ? redirect.message : null;
    const awaitRecovery = redirect?.kind === 'recovery';
    let resolveReady: () => void = () => {};
    this.ready = new Promise((r) => { resolveReady = r; });
    client.auth.onAuthStateChange((event, session) => {
      const next = authUserOf(session);
      this.accessToken = session?.access_token ?? null;
      const provider = (session?.user.app_metadata as { provider?: unknown } | undefined)?.provider;
      this.provider = typeof provider === 'string' ? provider : null;
      let changed = next?.id !== this.current?.id;
      this.current = next;
      if (event === 'PASSWORD_RECOVERY') {
        this.recovering = true;
        changed = true;
      } else if (!next) {
        this.recovering = false;
      }
      // Private channels authorise with the session token; keep it current.
      void client.realtime.setAuth(this.accessToken);
      if (!awaitRecovery || event === 'PASSWORD_RECOVERY' || !next) resolveReady();
      if (changed) for (const l of this.listeners) l(next);
    });
    if (awaitRecovery) {
      // A reset link whose token supabase-js rejects ends with the saved
      // session (or none) and no recovery event; don't wait forever.
      setTimeout(() => {
        if (!this.recovering) this.linkError ??= 'That reset link did not work. Please ask for a new one.';
        resolveReady();
      }, 10_000);
    }
  }

  /** Returns the signed-in user. */
  user(): AuthUser | null {
    return this.current;
  }

  /** Registers an auth listener. */
  onAuthChange(listener: (user: AuthUser | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Creates an account; the username travels as metadata and the database trigger stores it. */
  async signUp(email: string, password: string, username: string, captchaToken?: string): Promise<boolean> {
    const { data, error } = await this.client.auth.signUp({
      email,
      password,
      options: {
        data: { username },
        captchaToken,
        emailRedirectTo: typeof location === 'undefined' ? undefined : authReturnUrl(location.href),
      },
    });
    authError(error);
    return !data.session;
  }

  /** Signs in with a password; Supabase checks the Turnstile token with Cloudflare first. */
  async signIn(email: string, password: string, captchaToken?: string): Promise<void> {
    const { error } = await this.client.auth.signInWithPassword({ email, password, options: { captchaToken } });
    authError(error);
  }

  /** Signs out locally (and, in the app, out of the phone's Google sign-in so another account can be picked). */
  async signOut(): Promise<void> {
    const provider = this.currentProvider();
    const { error } = await this.client.auth.signOut({ scope: 'local' });
    this.recovering = false;
    if (provider && currentPlatform() !== 'web') await nativeSignOut(provider, this.config.googleClientIds ?? { web: null, ios: null });
    authError(error);
  }

  /** Reads the project's public auth settings and keeps the providers that work on this platform. */
  async providers(): Promise<AuthProviders> {
    try {
      const res = await fetch(`${this.config.url}/auth/v1/settings`, { headers: { apikey: this.config.anonKey } });
      if (!res.ok) return { google: false, apple: false };
      return offeredProviders((await res.json()) as AuthSettings, currentPlatform(), this.config);
    } catch {
      return { google: false, apple: false };
    }
  }

  /** Signs in with Google: OAuth redirect on the website, the phone's sheet in the app. */
  signInWithGoogle(): Promise<void> {
    return this.signInWith('google');
  }

  /** Signs in with Apple: OAuth redirect on the website, the phone's sheet in the app. */
  signInWithApple(): Promise<void> {
    return this.signInWith('apple');
  }

  /**
   * Signs in with `provider`. On the website supabase-js navigates the page
   * to the provider. In the app the phone's sheet returns an ID token that
   * Supabase exchanges for a session (no "are you human?" check is needed:
   * Supabase skips it for ID tokens, which Google or Apple already vouch for).
   */
  private async signInWith(provider: NativeProvider): Promise<void> {
    if (currentPlatform() === 'web') {
      const redirectTo = typeof location === 'undefined' ? undefined : authReturnUrl(location.href);
      const { error } = await this.client.auth.signInWithOAuth({ provider, options: { redirectTo } });
      authError(error);
      return;
    }
    const id = await nativeIdToken(provider, this.config.googleClientIds ?? { web: null, ios: null });
    const { error } = await this.client.auth.signInWithIdToken({ provider: id.provider, token: id.token, nonce: id.nonce });
    authError(error);
  }

  /** The provider the current session signed in with, when it is Google or Apple. */
  private currentProvider(): NativeProvider | null {
    return this.provider === 'google' || this.provider === 'apple' ? this.provider : null;
  }

  /**
   * Deletes the account through the database's `delete_my_account` function
   * (it can only ever delete the caller), then clears the now-dead session.
   */
  async deleteAccount(): Promise<void> {
    if (!this.current) throw new OnlineError('auth', 'Please sign in first.');
    const { error } = await this.client.rpc('delete_my_account');
    if (error) throw new OnlineError('network', `Could not delete your account (${error.message}). Please try again.`);
    await this.signOut().catch(() => { /* the session is gone with the account either way */ });
  }

  /** Renames the profile, then marks the name as chosen in the account's metadata. */
  async chooseUsername(username: string): Promise<void> {
    await this.rename(username);
    const { data, error } = await this.client.auth.updateUser({ data: { username } });
    authError(error);
    if (data.user && this.current?.id === data.user.id) this.current = authUserOf({ user: data.user });
  }

  /** Asks Supabase to email a reset link that returns to this page. */
  async requestPasswordReset(email: string, captchaToken?: string): Promise<void> {
    const redirectTo = typeof location === 'undefined' ? undefined : authReturnUrl(location.href);
    const { error } = await this.client.auth.resetPasswordForEmail(email, { redirectTo, captchaToken });
    authError(error);
  }

  /** Reports whether a reset link's sign-in still needs its new password. */
  inPasswordRecovery(): boolean {
    return this.recovering && this.current !== null;
  }

  /** Saves the new password on the account (the reset link's session authorises it). */
  async updatePassword(password: string): Promise<void> {
    if (!this.current) throw new OnlineError('auth', 'Your reset link has expired. Please ask for a new one.');
    const { error } = await this.client.auth.updateUser({ password });
    authError(error);
    this.recovering = false;
  }

  /** Hands over the failed-link explanation once. */
  takeLinkError(): string | null {
    const message = this.linkError;
    this.linkError = null;
    return message;
  }

  /** Reads profiles by id. */
  async profiles(ids: string[]): Promise<Profile[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.client.from('profiles').select('*').in('id', ids);
    readError(error);
    return data ?? [];
  }

  /** Updates the caller's username (row-level security limits this to their own row). */
  async rename(username: string): Promise<void> {
    if (!this.current) throw new OnlineError('auth', 'Please sign in first.');
    const { error } = await this.client.from('profiles').update({ username }).eq('id', this.current.id);
    if (error?.code === '23505') throw new OnlineError('conflict', 'That username is taken.');
    readError(error);
  }

  /**
   * Reads the top of the leaderboard: players with at least
   * LEADERBOARD_MIN_MATCHES rated matches, by rating or by wins. Ties are
   * broken by the other measure, then by name, so the order is stable.
   */
  async leaderboard(limit: number, order: LeaderboardOrder = 'rating'): Promise<Profile[]> {
    const other = order === 'rating' ? 'wins' : 'rating';
    const { data, error } = await this.client.from('profiles').select('*')
      .gte('games_played', LEADERBOARD_MIN_MATCHES)
      .order(order, { ascending: false }).order(other, { ascending: false }).order('username')
      .limit(limit);
    readError(error);
    return data ?? [];
  }

  /** Counts listed players rated above `rating` (a count-only request; no rows are sent). */
  async playersRatedAbove(rating: number): Promise<number> {
    const { count, error } = await this.client.from('profiles').select('id', { count: 'exact', head: true })
      .gte('games_played', LEADERBOARD_MIN_MATCHES).gt('rating', rating);
    readError(error);
    return count ?? 0;
  }

  /** Calls the rating_gains database function (see the seasons migration). */
  async ratingGains(from: Date, to: Date, minMatches: number, limit: number): Promise<Gain[]> {
    const { data, error } = await this.client.rpc('rating_gains', {
      p_from: from.toISOString(), p_to: to.toISOString(), p_min_matches: minMatches, p_limit: limit,
    });
    readError(error);
    return data ?? [];
  }

  /** Calls the season_trophies database function (see the seasons migration). */
  async seasonTrophies(ids: string[]): Promise<Trophy[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.client.rpc('season_trophies', { p_players: ids });
    readError(error);
    return data ?? [];
  }

  /** Reads player_stats rows by player id (public; see the player stats migration). */
  async playerStats(ids: string[]): Promise<PlayerStats[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.client.from('player_stats').select(STATS_COLUMNS).in('player_id', ids);
    readError(error);
    return data ?? [];
  }

  /** Reads the longest current streaks; ties go to the longer best streak. */
  async topStreaks(limit: number): Promise<PlayerStats[]> {
    const { data, error } = await this.client.from('player_stats').select(STATS_COLUMNS).gt('current_streak', 0)
      .order('current_streak', { ascending: false }).order('best_streak', { ascending: false }).limit(limit);
    readError(error);
    return data ?? [];
  }

  /** Reads the caller's stats row (absent until their first counted game) and unlocks. */
  async myRewards(): Promise<RewardsSnapshot> {
    const me = this.requireUser();
    const [stats, unlocks] = await Promise.all([
      this.client.from('player_stats').select(REWARD_STAT_COLUMNS.join(', ')).eq('player_id', me).maybeSingle(),
      this.client.from('cosmetic_unlocks').select('item, seen').eq('player', me),
    ]);
    readError(stats.error);
    readError(unlocks.error);
    // The column list is built from the catalogue at runtime, so supabase-js cannot type this row.
    const row = (stats.data ?? {}) as unknown as Partial<RewardStats>;
    return {
      stats: { ...emptyStats(), ...row },
      unlocks: new Map((unlocks.data ?? []).map((u) => [u.item, { seen: u.seen }])),
    };
  }

  /** Calls record_bot_game (rate-limited by the database). */
  async recordBotGame(level: AiLevel, won: boolean): Promise<string[]> {
    this.requireUser();
    const { data, error } = await this.client.rpc('record_bot_game', { p_level: level, p_won: won });
    readError(error);
    return data ?? [];
  }

  /** Calls merge_guest_progress (the database allows it once per account). */
  async mergeGuestProgress(progress: GuestProgress): Promise<string[]> {
    this.requireUser();
    const { data, error } = await this.client.rpc('merge_guest_progress', {
      p_games: progress.games, p_easy: progress.easy, p_medium: progress.medium, p_hard: progress.hard,
    });
    readError(error);
    return data ?? [];
  }

  /** Calls equip_cosmetic, which refuses items the player does not own. */
  async equip(kind: CosmeticKind, itemId: string | null): Promise<void> {
    this.requireUser();
    const { error } = await this.client.rpc('equip_cosmetic', { p_kind: kind, p_item: itemId });
    if (error?.message.includes('not unlocked')) throw new OnlineError('forbidden', 'You have not unlocked that yet.');
    readError(error);
  }

  /** Calls mark_cosmetics_seen. */
  async markRewardsSeen(): Promise<void> {
    this.requireUser();
    const { error } = await this.client.rpc('mark_cosmetics_seen');
    readError(error);
  }

  /** The signed-in player's id; throws an 'auth' OnlineError when nobody is signed in. */
  private requireUser(): string {
    if (!this.current) throw new OnlineError('auth', 'Please sign in first.');
    return this.current.id;
  }

  /** Reads the caller's waiting and active games, and rematches offered to them. */
  async myOpenGames(limit: number): Promise<OnlineGame[]> {
    if (!this.current) return [];
    const me = this.current.id;
    const { data, error } = await this.client.from('games').select(GAME_COLUMNS)
      .or(`dark.eq.${me},light.eq.${me},invited.eq.${me}`).in('status', ['waiting', 'active'])
      .order('updated_at', { ascending: false }).limit(limit);
    readError(error);
    return Promise.all((data ?? []).map((g) => this.withCode(fromRow<GameRow>(g))));
  }

  /** Reads one game. */
  async getGame(id: string): Promise<OnlineGame | null> {
    const { data, error } = await this.client.from('games').select(GAME_COLUMNS).eq('id', id).maybeSingle();
    readError(error);
    return data ? this.withCode(fromRow<GameRow>(data)) : null;
  }

  /** Reads the caller's finished games. */
  async myFinishedGames(limit: number): Promise<OnlineGame[]> {
    if (!this.current) return [];
    const me = this.current.id;
    const { data, error } = await this.client.from('games').select(GAME_COLUMNS)
      .or(`dark.eq.${me},light.eq.${me}`).eq('status', 'finished')
      .order('updated_at', { ascending: false }).limit(limit);
    readError(error);
    return (data ?? []).map((g) => ({ ...fromRow<GameRow>(g), code: '' }));
  }

  /** Reads the games of a ranked match in order. */
  async matchGames(matchId: string): Promise<OnlineGame[]> {
    const { data, error } = await this.client.from('games').select(GAME_COLUMNS)
      .eq('match_id', matchId).order('match_game', { ascending: true });
    readError(error);
    return (data ?? []).map((g) => ({ ...fromRow<GameRow>(g), code: '' }));
  }

  /** Reads ranked matches by id. */
  async getMatches(ids: string[]): Promise<OnlineMatch[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.client.from('matches').select('*').in('id', ids);
    readError(error);
    return (data ?? []).map(fromRow<OnlineMatch>);
  }

  /** Reads one match. */
  async getMatch(id: string): Promise<OnlineMatch | null> {
    const { data, error } = await this.client.from('matches').select('*').eq('id', id).maybeSingle();
    readError(error);
    return data ? fromRow<OnlineMatch>(data) : null;
  }

  /**
   * Adds the invite code to a game read from the table, which never includes
   * it. Only a waiting game needs one (its link is shown until someone joins),
   * and the database only reveals it to a player seated in that game.
   */
  private async withCode(game: GameRow): Promise<OnlineGame> {
    if (game.status !== 'waiting' || !this.current) return { ...game, code: '' };
    const { data, error } = await this.client.rpc('invite_code', { p_game: game.id });
    readError(error);
    return { ...game, code: typeof data === 'string' ? data : '' };
  }

  /** Sends a game request and returns the updated game. */
  async send(req: GameRequest): Promise<OnlineGame> {
    const body = await this.post(req);
    if ('game' in body) return body.game;
    throw new OnlineError('server_error', 'The game server sent an unexpected reply.');
  }

  /** Sends a matchmaking request. */
  seek(mode: GameMode): Promise<SeekReply> {
    return this.post({ action: 'seek', mode });
  }

  /** Leaves the matchmaking queue. */
  unseek(): Promise<SeekReply> {
    return this.post({ action: 'unseek' });
  }

  /** Leaves the queue with a keepalive request, which the browser finishes even after the page is gone. */
  unseekOnExit(): void {
    if (!this.accessToken) return;
    void fetch(this.functionUrl(), {
      method: 'POST', keepalive: true, headers: this.headers(), body: JSON.stringify({ action: 'unseek' } satisfies GameRequest),
    }).catch(() => {});
  }

  /** Subscribes to the signed-in player's private queue channel. */
  watchQueue(onMatched: (gameId: string) => void): () => void {
    const me = this.current?.id;
    if (!me) return () => {};
    let stopped = false;
    const channel = this.client.channel(`queue:${me}`, { config: { private: true } });
    channel
      .on('broadcast', { event: 'matched' }, ({ payload }) => {
        const id = (payload as { game_id?: unknown }).game_id;
        if (!stopped && typeof id === 'string') onMatched(id);
      })
      .subscribe();
    return () => {
      stopped = true;
      void this.client.removeChannel(channel);
    };
  }

  /** The game server function's address. */
  private functionUrl(): string {
    return `${this.config.url}/functions/v1/game`;
  }

  /** Headers for a request to the game function: the session token and the project key. */
  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.accessToken}`, apikey: this.config.anonKey, 'Content-Type': 'application/json' };
  }

  /** POSTs a request to the game function with the session token; returns its successful reply or throws an OnlineError. */
  private async post(req: GameRequest): Promise<Exclude<GameResponse, { error: unknown }>> {
    if (!this.accessToken) throw new OnlineError('unauthorized', 'Please sign in to play online.');
    let res: Response;
    try {
      res = await fetch(this.functionUrl(), { method: 'POST', headers: this.headers(), body: JSON.stringify(req) });
    } catch {
      throw new OnlineError('network', 'Could not reach the game server. Check your connection.');
    }
    const body = (await res.json().catch(() => null)) as GameResponse | null;
    if (body && 'error' in body) throw new OnlineError(body.error.code, body.error.message);
    if (body && ('game' in body || 'seeking' in body)) return body;
    throw new OnlineError('server_error', `The game server replied with HTTP ${res.status}.`);
  }

  /** Subscribes to the game's private broadcast channel. */
  watch(gameId: string, onGame: (game: OnlineGame) => void): () => void {
    let stopped = false;
    const channel = this.client.channel(`game:${gameId}`, { config: { private: true } });
    channel
      .on('broadcast', { event: 'game' }, ({ payload }) => {
        // Live updates leave out the private invite code.
        if (!stopped) onGame({ ...(payload as OnlineGame), code: '' });
      })
      .subscribe((status) => {
        // Fill any gap missed while (re)connecting by reading the row once.
        if (status !== 'SUBSCRIBED') return;
        void this.getGame(gameId).then((g) => { if (g && !stopped) onGame(g); }).catch(() => {});
      });
    return () => {
      stopped = true;
      void this.client.removeChannel(channel);
    };
  }
}
