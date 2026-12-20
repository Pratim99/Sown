/**
 * The online card in the side panel and the leaderboard card. Pure DOM:
 * it draws whichever screen the coordinator asks for (connecting, sign in,
 * lobby, game) and reports button presses through OnlineActions. It holds
 * no online state of its own.
 */
import { PLAYER_NAMES, type Player } from '../../core';
import {
  BETWEEN_GAMES_MS, MATCH_GAMES, formatPoints, matchOutcome, otherRole, roleOnSide, type GameMode, type MatchRole, type OnlineMatch,
} from '../../shared/match';
import { USERNAME_PATTERN, type OnlineGame, type Profile } from '../../shared/protocol';
import { LEADERBOARD_MIN_MATCHES, PROVISIONAL_MATCHES, formatRating, isProvisional } from '../../shared/rating';
import { TIME_CONTROLS, describeTimeControl, formatClock } from '../../shared/turnClock';
import type { CaptchaStatus } from '../../online/turnstile';
import type { AuthProviders } from '../../online/backend';
import { flairBadge, titleLine } from '../cosmetics/badges';
import { clearChildren, htmlEl } from '../dom';
import type { RecentItem, RematchState } from './history';

/** What the player can ask the online coordinator to do. */
export interface OnlineActions {
  signIn(email: string, password: string): void;
  signUp(email: string, password: string, username: string): void;
  signOut(): void;
  /** Signs in with Google (Google's page on the website, the phone's sheet in the app). */
  signInWithGoogle(): void;
  /** Signs in with Apple, the same way. */
  signInWithApple(): void;
  /** Deletes the signed-in account for good (after the player confirmed twice). */
  deleteAccount(): void;
  /** Sets the username of an account made through Google. */
  chooseUsername(username: string): void;
  /** Opens the "forgot your password?" screen, with `email` filled in if the player typed one. */
  openForgotPassword(email: string): void;
  /** Leaves the "forgot your password?" screen for the sign-in form. */
  openSignIn(): void;
  /** Emails a password reset link to `email`. */
  requestPasswordReset(email: string): void;
  /** Saves the new password chosen after following a reset link. */
  setNewPassword(password: string): void;
  /** Abandons a password reset: signs out the session the reset link opened. */
  cancelPasswordReset(): void;
  /** Starts a casual game or a ranked match, playing `side` in the first game. */
  createGame(side: Player, mode: GameMode): void;
  /** Looks for an opponent for `mode` through matchmaking. */
  findOpponent(mode: GameMode): void;
  /** Stops looking for an opponent. */
  cancelSearch(): void;
  joinGame(code: string): void;
  resumeGame(gameId: string): void;
  /** Opens a finished game exactly as it is (from the recent list, or another game of the same match). */
  openPastGame(gameId: string): void;
  /** Withdraws the waiting game on screen (the invited player of a rematch offer declines it this way). */
  cancelGame(): void;
  /** Offers a rematch of the finished game on screen (or accepts the opponent's, if they offered first). */
  offerRematch(): void;
  /** Accepts rematch offer `gameId`. */
  acceptRematch(gameId: string): void;
  /** Declines rematch offer `gameId`. */
  declineRematch(gameId: string): void;
  /** Shows the finished game on screen as it stood after `ply` half-moves. */
  reviewTo(ply: number): void;
  /** Resigns the game on screen; `wholeMatch` concedes its ranked match too. */
  resign(wholeMatch: boolean): void;
  /** Opens the next game of the match on screen. */
  openNextGame(): void;
  backToLobby(): void;
}

/** One unfinished game in the lobby list. */
export interface OpenGameItem {
  game: OnlineGame;
  /** The opponent's username, or null while nobody has joined. */
  opponent: string | null;
  yourTurn: boolean;
  /** True for a rematch offer made to the local player (by `opponent`). */
  offeredToYou: boolean;
}

/** Everything the lobby screen shows. */
export interface LobbyModel {
  profile: Profile | null;
  openGames: OpenGameItem[];
  /** Recent casual games and ranked matches, most recent first. */
  recent: RecentItem[];
}

/** A search for an opponent in progress, as shown in the card. */
export interface SearchModel {
  mode: GameMode;
  /** The rating the search uses, or null until the server has answered. */
  rating: number | null;
  /** How long the player has been searching, in milliseconds. */
  waitedMs: number;
  /** How far from their rating an opponent may be right now (ranked), or null for any rating. */
  range: number | null;
}

/** Both players' clocks in an active game, as shown in the card. */
export interface GameClocks {
  /** Milliseconds left on [Dark, Light]'s clock (negative once run out). */
  msLeft: [number, number];
  /** The side whose clock is running (whose turn it is). */
  toMove: Player;
  /** True when it is the local player's turn. */
  yours: boolean;
  /** Milliseconds until the running clock starts (the break between games of a match), or 0. */
  startsInMs: number;
}

/** The ranked match a game belongs to, as shown in the card. */
export interface MatchModel {
  match: OnlineMatch;
  /** Usernames of players A and B (null while loading or for a deleted account). */
  names: [string | null, string | null];
  /** The local player's role, or null when watching. */
  role: MatchRole | null;
}

/** Everything the in-game screen shows. */
export interface GameModel {
  game: OnlineGame;
  /** The local player's side, or null when watching someone else's game. */
  side: Player | null;
  /** Profiles of the Dark and Light players (null for an open seat or while loading). */
  players: [Profile | null, Profile | null];
  /** The shareable invite link, or null when the invite code is not known. */
  inviteUrl: string | null;
  /** The game's ranked match, or null for a casual game (or while it loads). */
  match: MatchModel | null;
  /** The rematch line under a finished game, or null when none applies. */
  rematch: RematchState | null;
  /** A finished game's replay position: `ply` of `total` half-moves shown. Null while the game is not over. */
  review: { ply: number; total: number } | null;
  /** The games of a finished ranked match, to switch between (empty otherwise). */
  matchGames: { id: string; number: number }[];
}

/** The line under the human check for each of its states (null: no line). */
const CAPTCHA_NOTES: Record<CaptchaStatus, string | null> = {
  pending: 'Checking that you are human…',
  ready: null,
  expired: 'The check expired; it is running again.',
  error: 'The human check could not run. Reload the page, or allow challenges.cloudflare.com if a blocker is on.',
};

/** Tone of the one-line message under the card's content. */
export type MessageTone = 'info' | 'error';

/** Shared component classes (defined once in styles/main.css, so online screens match the panel). */
const LABEL = 'field-label';
const INPUT = 'input';
const SELECT = 'select';
const HEADING = 'card-title';
const LINK = 'link';

/** Google's "G" mark (fill, path), from Google's sign-in branding guidelines. */
const GOOGLE_MARK: [string, string][] = [
  ['#EA4335', 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z'],
  ['#4285F4', 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z'],
  ['#FBBC05', 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z'],
  ['#34A853', 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z'],
];

/** Apple's logo as one path (viewBox 0 0 814 1000), for the Sign in with Apple button. */
const APPLE_MARK = 'M788 341c-6 4-108 62-108 190 0 148 130 200 134 202-1 3-21 72-69 142-43 62-88 124-156 124s-86-40-165-40c-77 0-104 41-166 41s-106-57-156-127C44 791 0 671 0 556c0-184 120-282 238-282 63 0 115 41 155 41 38 0 97-44 168-44 27 0 124 2 188 70zM555 169c30-35 51-84 51-133 0-7-1-14-2-19-48 2-105 32-140 72-27 31-53 80-53 130 0 8 1 15 2 18 3 1 8 1 13 1 43 0 97-29 129-69z';

/** Shortest password the forms accept (Supabase checks its own minimum too). */
export const MIN_PASSWORD_LENGTH = 8;

/** Renders the online and leaderboard cards. */
export class OnlineView {
  private readonly body: HTMLElement;
  /** The turn line ("Your turn · 9:41 left") of the active game card, or null when no game is active. */
  private clock: HTMLElement | null = null;
  /** Each player's clock in the active game card ([Dark, Light]), or null when no game is active. */
  private playerClocks: [HTMLElement, HTMLElement] | null = null;
  private readonly message: HTMLElement;
  private readonly board: HTMLOListElement;
  /** The sign-in form's submit button and human-check note, while that form is shown. */
  private authSubmit: HTMLButtonElement | null = null;
  private captchaNote: HTMLElement | null = null;
  /** The search screen's time and range lines, while it is shown. */
  private searchLines: { time: HTMLElement; range: HTMLElement } | null = null;
  /**
   * The lobby's choices (game type, your colour in game 1). The lobby is
   * drawn again once your games have loaded, so the choices are kept here
   * rather than reset by every redraw.
   */
  private lobbyChoice: { mode: GameMode; side: Player } = { mode: 'ranked', side: 0 };

  /** Builds both cards' frames inside the panel's online and leaderboard slots. */
  constructor(host: HTMLElement, leaderboardHost: HTMLElement, private readonly actions: OnlineActions) {
    this.body = htmlEl('div', { class: 'flex flex-col gap-3' });
    this.message = htmlEl('p', { class: 'mt-2 text-sm', role: 'status', hidden: '' });
    clearChildren(host);
    host.append(htmlEl('h2', { class: HEADING }, ['Online play']), this.body, this.message);

    this.board = htmlEl('ol', { class: 'm-0 list-none p-0 text-sm tabular-nums' });
    clearChildren(leaderboardHost);
    leaderboardHost.append(htmlEl('h2', { class: HEADING }, ['Leaderboard']), this.board);
  }

  // ---------------------------------------------------------------- screens

  /** Shows a short "please wait" line, e.g. while connecting. */
  showLoading(text: string): void {
    this.setBody([htmlEl('p', { class: 'animate-pulse text-sm text-ink-dim' }, [text])]);
  }

  /**
   * Shows the sign-in / create-account form. `hint` explains why (e.g. an
   * invite link needs an account). With `captcha`, the form gets an empty
   * slot for the human check, which is returned for the caller to fill, and
   * its submit button stays off until setCaptchaStatus('ready'). Each
   * provider in `providers` gets a "Continue with …" button above the form
   * (Apple first, as Apple's design rules ask for in the iOS app).
   */
  showSignedOut(hint: string | null, captcha = false, providers: AuthProviders = { google: false, apple: false }): HTMLElement | null {
    let signUp = false;
    const email = htmlEl('input', { type: 'email', name: 'email', autocomplete: 'email', required: '', class: INPUT });
    const password = htmlEl('input', {
      type: 'password', name: 'password', autocomplete: 'current-password', required: '', minlength: MIN_PASSWORD_LENGTH, class: INPUT,
    });
    const username = htmlEl('input', {
      type: 'text', name: 'username', autocomplete: 'username', minlength: 3, maxlength: 20,
      pattern: USERNAME_PATTERN.source.slice(1, -1), placeholder: 'letters, digits, _', class: INPUT,
    });
    const userRow = htmlEl('label', { class: LABEL, hidden: '' }, ['Username', username]);
    const submit = htmlEl('button', { type: 'submit', class: 'btn btn-gold' }, ['Sign in']);
    const toggle = htmlEl('button', { type: 'button', class: LINK });
    const forgot = htmlEl('button', { type: 'button', class: LINK }, ['Forgot your password?']);
    forgot.addEventListener('click', () => this.actions.openForgotPassword(email.value.trim()));

    /** Switches the form between "sign in" and "create account". */
    const setMode = (up: boolean): void => {
      signUp = up;
      userRow.hidden = !up;
      username.required = up;
      password.autocomplete = up ? 'new-password' : 'current-password';
      submit.textContent = up ? 'Create account' : 'Sign in';
      toggle.textContent = up ? 'I already have an account' : 'New here? Create an account';
      forgot.hidden = up;
    };
    setMode(false);
    toggle.addEventListener('click', () => setMode(!signUp));

    const slot = captcha ? htmlEl('div', { class: 'min-h-[65px]' }) : null;
    const note = htmlEl('p', { class: 'text-xs text-ink-dim', hidden: '' });
    const form = htmlEl('form', { class: 'flex flex-col gap-2.5' }, [
      htmlEl('label', { class: LABEL }, ['Email', email]),
      htmlEl('label', { class: LABEL }, ['Password', password]),
      userRow,
      ...(slot ? [slot, note] : []),
      submit,
      htmlEl('div', { class: 'flex flex-wrap justify-between gap-x-4 gap-y-1' }, [toggle, forgot]),
    ]);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (signUp) this.actions.signUp(email.value.trim(), password.value, username.value.trim());
      else this.actions.signIn(email.value.trim(), password.value);
    });
    const intro = hint ?? 'Sign in to play other people, keep your record and climb the leaderboard.';
    const providerButtons = [...(providers.apple ? [this.appleButton()] : []), ...(providers.google ? [this.googleButton()] : [])];
    const providerRow = providerButtons.length ? [...providerButtons, htmlEl('p', { class: 'text-center text-xs text-ink-faint' }, ['or'])] : [];
    this.setBody([htmlEl('p', { class: 'text-sm text-ink-dim' }, [intro]), ...providerRow, form]);
    this.authSubmit = submit;
    this.captchaNote = note;
    if (captcha) this.setCaptchaStatus('pending');
    return slot;
  }

  /**
   * Shows the "forgot your password?" form: an email field and a button that
   * emails a reset link. With `captcha`, it gets a slot for the human check
   * (returned for the caller to fill), like the sign-in form.
   */
  showForgotPassword(emailValue: string, captcha = false): HTMLElement | null {
    const email = htmlEl('input', { type: 'email', name: 'email', autocomplete: 'email', required: '', class: INPUT, value: emailValue });
    const submit = htmlEl('button', { type: 'submit', class: 'btn btn-gold' }, ['Email me a reset link']);
    const back = htmlEl('button', { type: 'button', class: `${LINK} self-start` }, ['Back to sign in']);
    back.addEventListener('click', () => this.actions.openSignIn());
    const slot = captcha ? htmlEl('div', { class: 'min-h-[65px]' }) : null;
    const note = htmlEl('p', { class: 'text-xs text-ink-dim', hidden: '' });
    const form = htmlEl('form', { class: 'flex flex-col gap-2.5' }, [
      htmlEl('label', { class: LABEL }, ['Email', email]),
      ...(slot ? [slot, note] : []),
      submit,
      back,
    ]);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.actions.requestPasswordReset(email.value.trim());
    });
    const intro = 'Enter the email you signed up with and we will send you a link to choose a new password.';
    this.setBody([htmlEl('p', { class: 'text-sm text-ink-dim' }, [intro]), form]);
    this.authSubmit = submit;
    this.captchaNote = note;
    if (captcha) this.setCaptchaStatus('pending');
    return slot;
  }

  /**
   * Shows the "choose a new password" form, after the player followed a
   * reset link. Both fields must match before anything is sent.
   */
  showSetPassword(email: string | null): void {
    /** Makes one new-password field. */
    const field = (name: string): HTMLInputElement => htmlEl('input', {
      type: 'password', name, autocomplete: 'new-password', required: '', minlength: MIN_PASSWORD_LENGTH, class: INPUT,
    });
    const password = field('new-password');
    const confirm = field('confirm-password');
    const submit = htmlEl('button', { type: 'submit', class: 'btn btn-gold' }, ['Save new password']);
    const cancel = htmlEl('button', { type: 'button', class: `${LINK} self-start` }, ['Cancel and sign out']);
    cancel.addEventListener('click', () => this.actions.cancelPasswordReset());
    const form = htmlEl('form', { class: 'flex flex-col gap-2.5' }, [
      htmlEl('label', { class: LABEL }, ['New password', password]),
      htmlEl('label', { class: LABEL }, ['Repeat new password', confirm]),
      submit,
      cancel,
    ]);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (password.value !== confirm.value) {
        this.setMessage('The two passwords do not match.', 'error');
        return;
      }
      this.actions.setNewPassword(password.value);
    });
    const who = email ? ` for ${email}` : '';
    this.setBody([htmlEl('p', { class: 'text-sm text-ink-dim' }, [`Choose a new password${who}.`]), form]);
  }

  /**
   * Asks a player who signed in with Google for their public username. The
   * field starts empty (their Google name is not suggested, so it is never
   * published by accident); `current` is the placeholder name they can keep.
   */
  showChooseUsername(current: string | null): void {
    const username = htmlEl('input', {
      type: 'text', name: 'username', autocomplete: 'username', required: '', minlength: 3, maxlength: 20,
      pattern: USERNAME_PATTERN.source.slice(1, -1), placeholder: 'letters, digits, _', class: INPUT,
    });
    const submit = htmlEl('button', { type: 'submit', class: 'btn btn-gold' }, ['Save username']);
    const form = htmlEl('form', { class: 'flex flex-col gap-2.5' }, [
      htmlEl('label', { class: LABEL }, ['Username', username]),
      submit,
    ]);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.actions.chooseUsername(username.value.trim());
    });
    const children: HTMLElement[] = [
      htmlEl('p', { class: 'text-sm text-ink-dim' }, ['Welcome! Choose the name other players will see on the board and the leaderboard.']),
      form,
    ];
    if (current) {
      const keep = htmlEl('button', { type: 'button', class: `${LINK} self-start` }, [`Keep ${current}`]);
      keep.addEventListener('click', () => this.actions.chooseUsername(current));
      children.push(keep);
    }
    this.setBody(children);
  }

  /** Shows the human check's state and allows submitting only while it holds a fresh token. */
  setCaptchaStatus(status: CaptchaStatus): void {
    if (!this.authSubmit || !this.captchaNote) return;
    this.authSubmit.disabled = status !== 'ready';
    const text = CAPTCHA_NOTES[status];
    this.captchaNote.hidden = text === null;
    this.captchaNote.textContent = text ?? '';
  }

  /** Shows the lobby: your profile, start or join a game, and your unfinished games. */
  showLobby(model: LobbyModel): void {
    const p = model.profile;
    const title = titleLine(p?.title);
    const who = htmlEl('div', { class: 'flex items-baseline justify-between gap-2' }, [
      htmlEl('span', { class: 'flex min-w-0 flex-col' }, [
        htmlEl('span', { class: 'flex items-center gap-1.5 text-lg font-semibold text-ink' }, [p?.username ?? '…', ...present(flairBadge(p?.flair, 18))]),
        ...present(title),
      ]),
      htmlEl('span', { class: 'text-sm text-ink-dim tabular-nums' }, [p ? `Rating ${ratingOf(p)} · ${record(p)}` : '']),
    ]);

    const side = htmlEl('select', { name: 'side', class: SELECT }, [
      htmlEl('option', { value: '0' }, ['Dark (moves first)']),
      htmlEl('option', { value: '1' }, ['Light']),
    ]);
    const mode = htmlEl('select', { name: 'mode', class: SELECT }, [
      htmlEl('option', { value: 'ranked' }, [describeMode('ranked')]),
      htmlEl('option', { value: 'casual' }, [describeMode('casual')]),
    ]);
    side.value = String(this.lobbyChoice.side);
    mode.value = this.lobbyChoice.mode;
    side.addEventListener('change', () => { this.lobbyChoice.side = Number(side.value) as Player; });
    mode.addEventListener('change', () => { this.lobbyChoice.mode = mode.value as GameMode; });
    const find = htmlEl('button', { type: 'button', class: 'btn btn-gold' }, ['Find opponent']);
    find.addEventListener('click', () => this.actions.findOpponent(mode.value as GameMode));
    const create = htmlEl('button', { type: 'button', class: 'btn' }, ['New game']);
    create.addEventListener('click', () => this.actions.createGame(Number(side.value) as Player, mode.value as GameMode));

    const code = htmlEl('input', {
      type: 'text', name: 'code', maxlength: 7, placeholder: 'Invite code', autocomplete: 'off',
      class: `${INPUT} min-w-0 flex-1 uppercase tracking-[0.2em]`,
    });
    const join = htmlEl('button', { type: 'submit', class: 'btn' }, ['Join']);
    const joinForm = htmlEl('form', { class: 'flex gap-2' }, [code, join]);
    joinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.actions.joinGame(code.value);
    });

    const games = model.openGames.map((item) => this.openGameRow(item));
    const recent = model.recent.map((item) => this.recentRow(item));
    const signOut = htmlEl('button', { type: 'button', class: 'text-sm text-ink-faint underline-offset-2 hover:text-ink hover:underline' }, ['Sign out']);
    signOut.addEventListener('click', () => this.actions.signOut());
    const accountRow = htmlEl('div', { class: 'flex flex-wrap items-center justify-between gap-2' }, [signOut, this.deleteAccountButton()]);

    this.setBody([
      who,
      htmlEl('label', { class: LABEL }, ['Game type', mode]),
      find,
      htmlEl('p', { class: '-mt-1.5 text-xs text-ink-faint' }, ['Plays someone who is also looking: ranked by similar rating. Colours are drawn at random.']),
      htmlEl('h3', { class: 'text-xs font-medium text-ink-faint' }, ['Or invite a friend']),
      htmlEl('div', { class: 'grid grid-cols-[1fr_auto] items-end gap-2' }, [htmlEl('label', { class: LABEL }, ['You play (first game)', side]), create]),
      joinForm,
      ...(games.length ? [htmlEl('div', { class: 'flex flex-col gap-1.5' }, [
        htmlEl('h3', { class: 'text-xs font-medium text-ink-faint' }, ['Your games']), ...games,
      ])] : []),
      ...(recent.length ? [htmlEl('div', { class: 'flex flex-col gap-1.5' }, [
        htmlEl('h3', { class: 'text-xs font-medium text-ink-faint' }, ['Recent games']), ...recent,
      ])] : []),
      accountRow,
    ]);
  }

  /**
   * Shows the search for an opponent: the game type, how long it has run,
   * which ratings are accepted right now, and a Cancel button. Later
   * updates go through updateSearch, which changes only the lines that move.
   */
  showSearch(model: SearchModel): void {
    const time = htmlEl('p', { class: 'animate-pulse text-lg font-semibold text-ink tabular-nums', 'data-search': '' });
    const range = htmlEl('p', { class: 'text-sm text-ink-dim tabular-nums' });
    this.setBody([
      htmlEl('p', { class: 'text-xs font-medium text-ink-faint' }, [describeMode(model.mode)]),
      time,
      range,
      this.button('Cancel search', () => this.actions.cancelSearch()),
    ]);
    this.searchLines = { time, range };
    this.updateSearch(model);
  }

  /** Refreshes the search screen's time and rating-range lines (no-op when it is not shown). */
  updateSearch(model: SearchModel): void {
    if (!this.searchLines) return;
    this.searchLines.time.textContent = `Looking for an opponent… ${formatClock(model.waitedMs)}`;
    this.searchLines.range.textContent = describeSearchRange(model);
  }

  /**
   * Shows the game in progress (or finished): what kind of game it is (and
   * the match score), the players and their clocks, the invite link while
   * waiting, and the actions that fit.
   */
  showGame(model: GameModel): void {
    const { game, side, players } = model;
    this.clock = null;
    this.playerClocks = null;
    const rows: HTMLElement[] = [gameHeading(model)];
    const clocks: HTMLElement[] = [];

    rows.push(htmlEl('div', { class: 'grid grid-cols-2 gap-2 text-sm' }, [0, 1].map((p) => {
      const profile = players[p];
      const name = profile?.username ?? (game[p === 0 ? 'dark' : 'light'] ? '…' : 'Open seat');
      const delta = game.rating_delta ? game.rating_delta[p] : null;
      const clock = htmlEl('span', { class: 'text-lg font-semibold tabular-nums text-ink-dim', 'data-clock': PLAYER_NAMES[p] }, [formatClock(game.clock_ms[p])]);
      clocks.push(clock);
      return htmlEl('div', { class: 'flex flex-col' }, [
        htmlEl('span', { class: 'flex items-center gap-1.5' }, [
          htmlEl('span', { class: `inline-block size-3 rounded-full bead-${p}` }),
          htmlEl('span', { class: side === p ? 'text-gold-hi' : 'text-ink' }, [side === p ? `${name} (you)` : name]),
          ...present(flairBadge(profile?.flair, 14)),
        ]),
        htmlEl('span', { class: 'text-ink-faint tabular-nums' }, [
          profile ? `${PLAYER_NAMES[p]} · ${ratingOf(profile)}${delta !== null ? ` (${delta >= 0 ? '+' : ''}${delta})` : ''}` : PLAYER_NAMES[p],
        ]),
        clock,
      ]);
    })));

    if (game.status === 'waiting' && game.invited) {
      rows.push(...this.rematchOfferRows(model));
    } else if (game.status === 'waiting' && model.inviteUrl && game.code) {
      const inviteUrl = model.inviteUrl;
      const link = htmlEl('input', { type: 'text', readonly: '', value: inviteUrl, class: `${INPUT} min-w-0 flex-1`, 'aria-label': 'Invite link' });
      const copy = htmlEl('button', { type: 'button', class: 'btn' }, ['Copy']);
      copy.addEventListener('click', () => {
        link.select();
        void navigator.clipboard?.writeText(inviteUrl).then(() => { copy.textContent = 'Copied'; }, () => {});
      });
      rows.push(
        htmlEl('p', { class: 'text-sm text-ink-dim' }, [
          'Send this link to your opponent, or tell them the code ',
          htmlEl('strong', { class: 'tracking-[0.2em] text-gold-hi' }, [game.code]),
          game.mode === 'ranked' ? '. The match starts when they join.' : '. The game starts when they join.',
        ]),
        htmlEl('div', { class: 'flex gap-2' }, [link, copy]),
        this.button('Cancel game', () => this.actions.cancelGame()),
      );
    } else if (game.status === 'active') {
      this.playerClocks = [clocks[0], clocks[1]];
      this.clock = htmlEl('p', { class: 'text-sm tabular-nums text-ink-dim', 'aria-live': 'off' });
      rows.push(this.clock);
      const buttons: HTMLElement[] = [this.button('Lobby', () => this.actions.backToLobby(), 'Leave this screen; the game stays open')];
      if (side !== null) {
        const ranked = game.mode === 'ranked';
        buttons.push(this.confirmButton(ranked ? 'Resign game' : 'Resign', () => this.actions.resign(false)));
        if (ranked) buttons.push(this.confirmButton('Concede match', () => this.actions.resign(true)));
      }
      rows.push(htmlEl('div', { class: 'flex gap-2.5 [&>*]:flex-1' }, buttons));
    } else {
      rows.push(htmlEl('p', { class: 'text-sm text-ink' }, [describeEnd(game, side, players)]));
      const match = model.match;
      if (match && game.next_game && match.match.status !== 'finished') {
        const next = (game.match_game ?? 0) + 1;
        const yourSide = match.role ? sideOfRole(match.match, next, match.role) : null;
        rows.push(
          htmlEl('p', { class: 'text-sm text-ink-dim' }, [
            `Game ${next} of the match is ready${yourSide === null ? '' : `; you play ${PLAYER_NAMES[yourSide]}`}. `
              + `${PLAYER_NAMES[0]}'s clock starts ${BETWEEN_GAMES_MS / 1000} seconds after the last game ended, or at ${PLAYER_NAMES[0]}'s first move.`,
          ]),
          htmlEl('div', { class: 'flex gap-2.5 [&>*]:flex-1' }, [
            this.button('Lobby', () => this.actions.backToLobby()),
            this.button(`Play game ${next}`, () => this.actions.openNextGame(), undefined, true),
          ]),
        );
      } else {
        if (match?.match.status === 'finished') rows.push(htmlEl('p', { class: 'text-sm text-gold-hi' }, [describeMatchEnd(match, game.result?.reason === 'abandon')]));
        if (model.matchGames.length > 1) rows.push(this.matchGameLinks(model));
        if (model.review) rows.push(this.reviewControls(model.review));
        rows.push(...this.rematchRows(model));
      }
    }
    this.setBody(rows);
  }

  /**
   * The card of a waiting rematch offer: for the player who offered it, a
   * note and Withdraw; for the invited player, Accept and Decline.
   */
  private rematchOfferRows(model: GameModel): HTMLElement[] {
    const { game, side, players } = model;
    const note = 'text-sm text-ink-dim';
    if (side !== null) {
      const opponent = players[1 - side]?.username ?? 'your opponent';
      return [
        htmlEl('p', { class: note }, [`You offered ${opponent} a rematch: you play ${PLAYER_NAMES[side]}. It starts when they accept.`]),
        htmlEl('div', { class: 'flex gap-2.5 [&>*]:flex-1' }, [
          this.button('Lobby', () => this.actions.backToLobby()),
          this.button('Withdraw', () => this.actions.cancelGame()),
        ]),
      ];
    }
    const yours: Player = game.dark === null ? 0 : 1;
    const offeredBy = players[1 - yours]?.username ?? 'Your opponent';
    return [
      htmlEl('p', { class: note }, [`${offeredBy} offers a rematch: you play ${PLAYER_NAMES[yours]}.`]),
      htmlEl('div', { class: 'flex gap-2.5 [&>*]:flex-1' }, [
        this.button('Decline', () => this.actions.declineRematch(game.id)),
        this.button('Accept', () => this.actions.acceptRematch(game.id), undefined, true),
      ]),
      this.button('Back to lobby', () => this.actions.backToLobby()),
    ];
  }

  /** The rematch line and buttons under a finished game (or just Back to lobby when none applies). */
  private rematchRows(model: GameModel): HTMLElement[] {
    const state = model.rematch;
    const lobby = (gold: boolean) => this.button('Back to lobby', () => this.actions.backToLobby(), undefined, gold);
    const pair = (...buttons: HTMLElement[]) => htmlEl('div', { class: 'flex gap-2.5 [&>*]:flex-1' }, buttons);
    const note = (text: string) => htmlEl('p', { class: 'text-sm text-ink-dim' }, [text]);
    const opponent = model.side === null ? null : model.players[1 - model.side]?.username ?? 'Your opponent';
    switch (state?.kind) {
      case 'available':
        return [pair(lobby(false), this.button('Rematch', () => this.actions.offerRematch(), 'Play again, colours swapped', true))];
      case 'offered':
        return [note(`You offered ${opponent ?? 'them'} a rematch.`), pair(lobby(false), this.button('Open offer', () => this.actions.resumeGame(state.gameId)))];
      case 'invited':
        return [
          note(`${opponent} offers a rematch: you play ${PLAYER_NAMES[state.side]}.`),
          pair(this.button('Decline', () => this.actions.declineRematch(state.gameId)),
            this.button('Accept', () => this.actions.acceptRematch(state.gameId), undefined, true)),
          lobby(false),
        ];
      case 'started':
        return [pair(lobby(false), this.button('Open rematch', () => this.actions.resumeGame(state.gameId), undefined, true))];
      case 'closed':
        return [note('The rematch was declined or withdrawn.'), lobby(true)];
      default:
        return [lobby(true)];
    }
  }

  /** Buttons to switch between the games of a finished ranked match, the one on screen marked. */
  private matchGameLinks(model: GameModel): HTMLElement {
    return htmlEl('div', { class: 'flex flex-wrap items-center gap-1.5 text-sm' }, [
      htmlEl('span', { class: 'text-ink-faint' }, ['Games']),
      ...model.matchGames.map(({ id, number }) => {
        const current = id === model.game.id;
        const btn = this.button(String(number), () => this.actions.openPastGame(id), `Game ${number} of the match`);
        btn.classList.add('px-2.5', 'py-0.5');
        if (current) {
          btn.classList.add('btn-gold');
          btn.setAttribute('aria-current', 'true');
        }
        return btn;
      }),
    ]);
  }

  /** Step-through controls for a finished game: first, back, "Move k of n", forward, last. */
  private reviewControls(review: { ply: number; total: number }): HTMLElement {
    const { ply, total } = review;
    const step = (label: string, title: string, to: number, enabled: boolean) => {
      const btn = this.button(label, () => this.actions.reviewTo(to), title);
      btn.setAttribute('aria-label', title);
      btn.classList.add('px-2.5', 'py-0.5');
      btn.disabled = !enabled;
      return btn;
    };
    return htmlEl('div', { class: 'flex items-center justify-between gap-1.5 text-sm' }, [
      step('⏮', 'First move', 0, ply > 0),
      step('◀', 'Previous move', ply - 1, ply > 0),
      htmlEl('span', { class: 'tabular-nums text-ink-dim', 'data-review': '' }, [`Move ${ply} of ${total}`]),
      step('▶', 'Next move', ply + 1, ply < total),
      step('⏭', 'Last move', total, ply < total),
    ]);
  }

  /**
   * Shows both players' clocks, the running one highlighted, and a line
   * such as "Your turn · 9:41 left" (gold under a minute). `null` clears the line.
   */
  showClock(clocks: GameClocks | null): void {
    if (!this.clock || !this.playerClocks) return;
    if (!clocks) {
      this.clock.textContent = '';
      return;
    }
    this.playerClocks.forEach((el, p) => {
      el.textContent = formatClock(clocks.msLeft[p]);
      const running = p === clocks.toMove;
      el.classList.toggle('text-gold-hi', running);
      el.classList.toggle('text-ink-dim', !running);
    });
    const ms = clocks.msLeft[clocks.toMove];
    const who = clocks.yours ? 'Your turn' : `${PLAYER_NAMES[clocks.toMove]}'s turn`;
    if (clocks.startsInMs > 0) {
      const whose = clocks.yours ? 'your' : 'their';
      this.clock.textContent = `${who} · ${whose} clock starts in ${formatClock(clocks.startsInMs)} or at ${whose} first move`;
      this.clock.classList.remove('text-gold-hi');
      this.clock.classList.add('text-ink-dim');
      return;
    }
    this.clock.textContent = ms > 0 ? `${who} · ${formatClock(ms)} left` : `${who} · time is up`;
    this.clock.classList.toggle('text-gold-hi', ms < 60_000);
    this.clock.classList.toggle('text-ink-dim', ms >= 60_000);
  }

  /** Fills the leaderboard; `meId` highlights the signed-in player. */
  showLeaderboard(top: Profile[], meId: string | null): void {
    clearChildren(this.board);
    if (top.length === 0) {
      this.board.append(htmlEl('li', { class: 'text-ink-faint' }, [`Players appear here after ${LEADERBOARD_MIN_MATCHES} ranked matches. Be the first!`]));
      return;
    }
    top.forEach((p, i) => {
      this.board.append(htmlEl('li', {
        class: `grid grid-cols-[1.6em_1fr_auto_auto] gap-x-2 py-0.5 ${p.id === meId ? 'text-gold-hi' : 'text-ink-dim'}`,
      }, [
        htmlEl('span', { class: 'text-ink-faint' }, [String(i + 1)]),
        htmlEl('span', { class: 'truncate' }, [p.username]),
        htmlEl('span', { class: 'text-ink-faint' }, [record(p)]),
        htmlEl('span', { class: 'text-right', title: ratingTitle(p) }, [ratingOf(p)]),
      ]));
    });
  }

  /** Shows (or clears, with null) the one-line message under the card. */
  setMessage(text: string | null, tone: MessageTone = 'info'): void {
    this.message.hidden = !text;
    this.message.textContent = text ?? '';
    this.message.className = `mt-2 text-sm ${tone === 'error' ? 'text-[#ffb3c0]' : 'text-ink-dim'}`;
  }

  // ---------------------------------------------------------------- helpers

  /** Replaces the card's content. */
  private setBody(children: HTMLElement[]): void {
    this.authSubmit = null;
    this.captchaNote = null;
    this.searchLines = null;
    clearChildren(this.body);
    this.body.append(...children);
  }

  /** Makes the "Continue with Google" button, with Google's four-colour mark. */
  private googleButton(): HTMLButtonElement {
    const btn = this.button('Continue with Google', () => this.actions.signInWithGoogle());
    btn.classList.add('flex', 'items-center', 'justify-center', 'gap-2');
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('aria-hidden', 'true');
    for (const [fill, d] of GOOGLE_MARK) {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('fill', fill);
      path.setAttribute('d', d);
      svg.append(path);
    }
    btn.prepend(svg);
    return btn;
  }

  /**
   * Makes the "Sign in with Apple" button: white Apple mark on black, as
   * Apple's design rules ask for on dark backgrounds.
   */
  private appleButton(): HTMLButtonElement {
    const btn = this.button('Continue with Apple', () => this.actions.signInWithApple());
    btn.classList.add('flex', 'items-center', 'justify-center', 'gap-2', '!bg-black', '!text-white');
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 814 1000');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '18');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('fill', 'currentColor');
    path.setAttribute('d', APPLE_MARK);
    svg.append(path);
    btn.prepend(svg);
    return btn;
  }

  /**
   * Makes the "Delete account" button. It takes three clicks: the first
   * arms it, the second shows what will be lost, the third deletes.
   */
  private deleteAccountButton(): HTMLButtonElement {
    let step = 0;
    const btn = htmlEl('button', { type: 'button', class: 'text-sm text-ink-faint underline-offset-2 hover:text-[#ffb3c0] hover:underline' }, ['Delete account']);
    btn.addEventListener('click', () => {
      step += 1;
      if (step === 1) {
        btn.textContent = 'Delete account? Click again';
        btn.classList.add('text-[#ffb3c0]');
      } else if (step === 2) {
        btn.textContent = 'Rating and record are lost for good. Delete?';
      } else {
        btn.disabled = true;
        this.actions.deleteAccount();
      }
    });
    return btn;
  }

  /** Makes a button that calls `onClick`. */
  private button(label: string, onClick: () => void, title?: string, gold = false): HTMLButtonElement {
    const btn = htmlEl('button', { type: 'button', class: gold ? 'btn btn-gold' : 'btn', title }, [label]);
    btn.addEventListener('click', onClick);
    return btn;
  }

  /**
   * Makes a button that needs a second click to act (no browser dialogs):
   * the first click turns it red and asks to confirm.
   */
  private confirmButton(label: string, onConfirm: () => void): HTMLButtonElement {
    let armed = false;
    const btn = this.button(label, () => {
      if (armed) {
        onConfirm();
        return;
      }
      armed = true;
      btn.textContent = `Confirm ${label.toLowerCase()}`;
      btn.classList.add('border-crimson', 'text-[#ffb3c0]');
    });
    return btn;
  }

  /** One row of the "Your games" list, with a Resume button. */
  /** One line of "Recent games": e.g. "Ranked vs bob · won 3–1 · +12 · Dec 17", with a Review button. */
  private recentRow(item: RecentItem): HTMLElement {
    const kind = item.mode === 'ranked' ? 'Ranked' : 'Casual';
    const parts = [`${kind} vs ${item.opponent ?? '…'}`, item.score ? `${item.outcome} ${item.score}` : item.outcome];
    if (item.ratingDelta !== null) parts.push(`${item.ratingDelta >= 0 ? '+' : ''}${item.ratingDelta}`);
    parts.push(new Date(item.endedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
    const open = this.button('Review', () => this.actions.openPastGame(item.gameId));
    open.classList.add('px-3', 'py-1', 'text-sm');
    const tone = item.outcome === 'won' ? 'text-ink' : 'text-ink-dim';
    return htmlEl('div', { class: 'flex items-center justify-between gap-2 text-sm' }, [
      htmlEl('span', { class: tone }, [parts.join(' · ')]),
      open,
    ]);
  }

  /** One line of "Your games": an unfinished game or a rematch offer, with an Open button. */
  private openGameRow(item: OpenGameItem): HTMLElement {
    const { game } = item;
    const kind = game.mode === 'ranked' ? `Ranked${game.match_game ? ` game ${game.match_game}` : ''}` : 'Casual';
    const text = item.offeredToYou ? `${kind} rematch offered by ${item.opponent ?? '…'}`
      : game.status === 'waiting' && game.invited ? `${kind} rematch offered to ${item.opponent ?? '…'}`
        : game.status === 'waiting' ? `${kind} · waiting for an opponent${game.code ? ` · code ${game.code}` : ''}`
          : `${kind} vs ${item.opponent ?? '…'} · ${item.yourTurn ? 'your turn' : 'their turn'}`;
    const resume = this.button('Open', () => this.actions.resumeGame(game.id));
    resume.classList.add('px-3', 'py-1', 'text-sm');
    return htmlEl('div', { class: 'flex items-center justify-between gap-2 text-sm' }, [
      htmlEl('span', { class: item.yourTurn || item.offeredToYou ? 'text-gold-hi' : 'text-ink-dim' }, [text]),
      resume,
    ]);
  }
}

/** A player's rating for display, with "?" while it is provisional. */
function ratingOf(p: Profile): string {
  return formatRating(p.rating, p.games_played);
}

/** Hover text explaining a provisional rating, or nothing once it is established. */
function ratingTitle(p: Profile): string {
  return isProvisional(p.games_played)
    ? `Provisional: settles after ${PROVISIONAL_MATCHES} ranked matches (${p.games_played} so far)`
    : '';
}

/** The game type as one line, e.g. "Ranked match · best of 5 · 10+5". */
function describeMode(mode: GameMode): string {
  return mode === 'ranked'
    ? `Ranked match · best of ${MATCH_GAMES} · ${describeTimeControl(TIME_CONTROLS.ranked)}`
    : `Casual game · ${describeTimeControl(TIME_CONTROLS.casual)} · unrated`;
}

/** Which opponents a search accepts right now, e.g. "Your rating 1200 · opponents 1100–1300". */
export function describeSearchRange(model: SearchModel): string {
  if (model.mode === 'casual') return 'The first player looking for a casual game.';
  if (model.rating === null) return 'Opponents close to your rating.';
  if (model.range === null) return `Your rating ${model.rating} · any opponent now`;
  return `Your rating ${model.rating} · opponents ${model.rating - model.range}–${model.rating + model.range}`;
}

/** "3–1–0" style win–loss–draw record. */
function record(p: Profile): string {
  return `${p.wins}–${p.losses}–${p.draws}`;
}

/** One sentence describing how a finished or cancelled game ended. */
export function describeEnd(game: OnlineGame, side: Player | null, players: [Profile | null, Profile | null]): string {
  if (game.status === 'aborted') {
    return game.invited ? 'The rematch was declined or withdrawn.' : 'This game was cancelled before anyone joined.';
  }
  const r = game.result;
  if (!r) return 'This game is over.';
  if (r.winner === null) return 'The game ended in a draw.';
  const winner = side === r.winner ? 'You' : players[r.winner]?.username ?? PLAYER_NAMES[r.winner];
  const how = r.reason === 'resign' ? 'by resignation'
    : r.reason === 'timeout' ? 'on time (the other clock ran out)'
      : r.reason === 'abandon' ? 'because the other player left (no activity for 2 minutes)'
      : r.reason === 'wells' ? 'by holding 5 wells' : 'on the final count';
  return `${winner} won ${how}.`;
}

/** The colour a player of `role` plays in game `gameNumber` of `match`. */
function sideOfRole(match: OnlineMatch, gameNumber: number, role: MatchRole): Player {
  return roleOnSide(match.a_first_side, gameNumber, 0) === role ? 0 : 1;
}

/** The score as "alice 2 – 1 bob" (players A and B). */
export function describeScore(model: MatchModel): string {
  const [a, b] = model.names;
  const [pa, pb] = model.match.points;
  return `${a ?? 'Player A'} ${formatPoints(pa)} – ${formatPoints(pb)} ${b ?? 'Player B'}`;
}

/**
 * One sentence on how a finished match ended, with the local player's rating
 * change: "You won the match 3–1." or, when the loser conceded before the
 * score decided it, "You won the match: bob conceded at 1–1."
 * `left` says the last game ended because the loser left: "bob left the match at 1–1."
 */
export function describeMatchEnd(model: MatchModel, left = false): string {
  const { match, role, names } = model;
  const winner = match.result?.winner ?? null;
  const delta = role && match.rating_delta ? match.rating_delta[role === 'a' ? 0 : 1] : null;
  const rating = delta === null ? '' : ` Rating ${delta >= 0 ? '+' : ''}${delta}.`;
  /** The display name of a role ("You" for the local player). */
  const nameOf = (r: MatchRole) => (r === role ? 'You' : names[r === 'a' ? 0 : 1] ?? `Player ${r.toUpperCase()}`);
  const [pa, pb] = match.points;
  if (winner === null) return `The match was drawn ${formatPoints(pa)}–${formatPoints(pb)}.${rating}`;
  const [won, lost] = winner === 'a' ? [pa, pb] : [pb, pa];
  const score = `${formatPoints(won)}–${formatPoints(lost)}`;
  const decided = matchOutcome(match.points, match.games_played)?.winner === winner;
  if (decided) return `${nameOf(winner)} won the match ${score}.${rating}`;
  const loser = otherRole(winner);
  return `${nameOf(winner)} won the match: ${loser === role ? 'you' : nameOf(loser)} ${left ? 'left' : 'conceded'} at ${score}.${rating}`;
}

/** The card's first line: the kind of game, and for a ranked game its number and the match score. */
function gameHeading(model: GameModel): HTMLElement {
  const { game, match } = model;
  const line = 'text-xs font-medium text-ink-faint';
  if (game.mode !== 'ranked') {
    return htmlEl('p', { class: line }, [`Casual game · ${describeTimeControl(TIME_CONTROLS.casual)} · unrated`]);
  }
  const which = game.match_game ? ` · game ${game.match_game} of ${MATCH_GAMES}` : ` · best of ${MATCH_GAMES}`;
  return htmlEl('div', { class: 'flex flex-col gap-0.5' }, [
    htmlEl('p', { class: line }, [`Ranked match${which} · ${describeTimeControl(TIME_CONTROLS.ranked)}`]),
    ...(match ? [htmlEl('p', { class: 'text-base font-semibold text-ink tabular-nums', 'data-score': '' }, [describeScore(match)])] : []),
  ]);
}

/** `el` as a one-item list, or an empty list when it is null (for optional children). */
function present(el: HTMLElement | null): HTMLElement[] {
  return el ? [el] : [];
}
