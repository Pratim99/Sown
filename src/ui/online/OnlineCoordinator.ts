/**
 * Runs online play in the browser: signs the player in, opens the lobby,
 * creates and joins games (casual or ranked), finds opponents through
 * matchmaking (see Matchmaker), follows the current game live
 * (and, in a ranked match, its score and next game), runs both players'
 * clocks, and sends the local player's moves to the server in order.
 *
 * It sits between three parts:
 * - the OnlineBackend (network: accounts, game server, live updates),
 * - the OnlineView (the online and leaderboard cards in the panel),
 * - the OnlineBoard (the GameController, which draws and animates the game).
 *
 * When a Turnstile site key is configured it also runs the "are you human?"
 * check on the sign-in and password reset forms and sends its token with
 * each attempt.
 *
 * Google and Apple sign-in: when the Supabase project has them turned on
 * (and, in the mobile app, the phone can do it natively), the form offers
 * "Continue with Apple / Google". A new account made this way first picks a
 * username.
 *
 * Account deletion: "Delete account" in the lobby removes the account and
 * everything tied to it (the app stores require this to be in the app).
 *
 * Password reset: "Forgot your password?" emails a link; the link opens this
 * page signed in for recovery, and the player must choose a new password
 * before anything else.
 *
 * The server is the source of truth. A local move is shown at once and sent
 * in the background; if the server refuses it, the game is reloaded from the
 * server's copy.
 */
import { PLAYER_NAMES, type Move, type Player } from '../../core';
import { withoutAuthParams } from '../../online/authRedirect';
import { OnlineError, loadBackend, type AuthProviders, type AuthUser, type OnlineBackend } from '../../online/backend';
import type { OnlineConfig } from '../../online/config';
import { roleOf, type GameMode, type OnlineMatch } from '../../shared/match';
import { isNewer, normalizeCode, sideOf, type GameRequest, type OnlineGame, type Profile } from '../../shared/protocol';
import { formatRating } from '../../shared/rating';
import { isNativeApp, shareableBase } from '../../platform/app';
import { SignInCancelled } from '../../online/nativeSignIn';
import { Captcha, loadTurnstile } from '../../online/turnstile';
import { readSaved, writeSaved } from '../../platform/storage';
import { OnlineView, describeEnd, type MatchModel, type OnlineActions } from './OnlineView';
import { clockStartsInMs, timeLeft, turnTimedOut } from '../../shared/turnClock';
import { Matchmaker } from './Matchmaker';
import { ActivityWatcher } from './ActivityWatcher';
import { recentEntries, rematchState, toRecentItem } from './history';
import { IDLE_LIMIT_MS, IDLE_WARNING_MS, mayHaveLeft } from '../../shared/presence';

/** The local player's place in the online game on the board. */
export interface OnlineSeat {
  /** The side the local player controls, or null when only watching. */
  side: Player | null;
  /** True while the game is active (moves may be made on your turn). */
  canPlay: boolean;
  /** True once the game has finished, including by resignation, which the rules engine does not see. */
  ended: boolean;
  /** Usernames of Dark and Light (null for an open seat or while loading). */
  names: [string | null, string | null];
}

/** What the coordinator needs from the board (implemented by GameController). */
export interface OnlineBoard {
  /** Shows the game's moves for `seat`; `force` reloads even if the board is ahead. */
  showOnlineGame(seat: OnlineSeat, moves: Move[], force?: boolean): void;
  /** Empties the board after leaving a game. */
  clearOnlineGame(): void;
  /** Shows the end-of-game banner. */
  showResult(title: string, detail: string): void;
  /** Shows who is signed in (null when nobody is), with their rating once known (formatted, e.g. "1216?"). */
  showAccount(name: string | null, rating?: string): void;
  /**
   * The signed-in account changed, or one of its online games ended: the
   * player's rewards may have changed (see ui/cosmetics/Rewards).
   */
  rewardsMayHaveChanged(backend: OnlineBackend): void;
}

/** Saved-preference name remembering the game on screen, so a reload returns to it (see ../storage). */
const CURRENT_GAME_KEY = 'online.game';

/** Players shown on the leaderboard. */
const LEADERBOARD_SIZE = 10;

/** Unfinished games listed in the lobby. */
const OPEN_GAMES_LIMIT = 8;

/** Casual games and ranked matches listed under "Recent games" in the lobby. */
const RECENT_GAMES_LIMIT = 8;

/** Finished games read to fill "Recent games" (a ranked match takes up to five of them). */
const RECENT_GAMES_SCAN = 40;

/** Coordinates the online backend, the online cards and the board. */
export class OnlineCoordinator implements OnlineActions {
  private readonly view: OnlineView;
  private backend: OnlineBackend | null = null;
  private connecting: Promise<OnlineBackend> | null = null;
  /** True while online mode is selected. */
  private active = false;
  /** Invite code from the page URL, joined after sign-in. */
  private pendingInvite: string | null = null;

  /** The game on the board, as last confirmed by the server. */
  private game: OnlineGame | null = null;
  /** The ranked match of the game on the board (null for a casual game or until loaded). */
  private match: OnlineMatch | null = null;
  /** Ticks once a second while a game is on screen, to run the clocks. */
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  /** When we last asked the server to end the game on time (ms), so we ask at most every few seconds. */
  private lastTimeoutClaim = 0;
  /** When we last asked the server to end the game because the opponent left (ms). */
  private lastAbandonClaim = 0;
  /** True while the "are you still there?" warning is showing. */
  private idleWarning = false;
  /** Reports the local player's activity in the game on screen (see presence.ts), once connected. */
  private activity: ActivityWatcher | null = null;
  private stopWatching: (() => void) | null = null;
  /** The rematch offered after the finished game on screen, once known, and its live updates. */
  private rematch: OnlineGame | null = null;
  private rematchId: string | null = null;
  private stopWatchingRematch: (() => void) | null = null;
  /** Half-moves shown while stepping through a finished game; null shows them all. */
  private reviewPly: number | null = null;
  /** The games of the finished ranked match on screen, for switching between them. */
  private matchGames: { id: string; number: number }[] = [];
  /** Cache of profiles by account id (names and ratings). */
  private readonly profiles = new Map<string, Profile>();
  /** Moves are sent one at a time, in order; each send waits for the previous reply. */
  private sendQueue: Promise<void> = Promise.resolve();
  /** The human check on the sign-in form, while that form is shown. */
  private captcha: Captcha | null = null;
  /** The search for an opponent ("Find opponent"), created once connected. */
  private matchmaker: Matchmaker | null = null;
  /** The project's other sign-in methods, read once after connecting. */
  private providers: AuthProviders = { google: false, apple: false };

  /** Creates the cards in the panel slots; nothing touches the network until activate(). */
  constructor(
    private readonly config: OnlineConfig,
    host: HTMLElement,
    leaderboardHost: HTMLElement,
    private readonly board: OnlineBoard,
  ) {
    this.view = new OnlineView(host, leaderboardHost, this);
  }

  // ---------------------------------------------------------------- lifecycle

  /** Online mode was chosen: connect (first time only) and show the right screen. */
  activate(inviteCode: string | null): void {
    this.active = true;
    if (inviteCode) this.pendingInvite = inviteCode;
    this.view.setMessage(null);
    if (this.backend) {
      void this.enter(this.backend.user());
      return;
    }
    this.view.showLoading('Connecting…');
    this.connect().then((b) => this.enter(b.user()), (err) => this.fail(err, 'Could not load online play.'));
  }

  /** Online mode was left: stop following the game. The board is reset by the controller. */
  deactivate(): void {
    this.active = false;
    this.matchmaker?.abandon();
    this.dropCaptcha();
    this.closeGame();
  }

  /** Loads supabase-js and restores any saved session, once. */
  private connect(): Promise<OnlineBackend> {
    this.connecting ??= loadBackend(this.config).then(async (backend) => {
      this.backend = backend;
      this.activity = new ActivityWatcher((gameId) => {
        backend.send({ action: 'active', gameId }).catch(() => { /* the next report will try again */ });
      });
      this.matchmaker = new Matchmaker(backend, {
        onStatus: (model) => this.view.updateSearch(model),
        onGame: (game) => void this.openGame(game),
        onError: (err) => {
          this.fail(err);
          void this.showLobby();
        },
      });
      this.providers = await backend.providers();
      backend.onAuthChange((user) => {
        if (this.active) void this.enter(user);
      });
      return backend;
    });
    return this.connecting;
  }

  /** Shows the right screen for `user`: sign-in, an invited or remembered game, or the lobby. */
  private async enter(user: AuthUser | null): Promise<void> {
    void this.refreshLeaderboard();
    if (this.backend) this.board.rewardsMayHaveChanged(this.backend);
    this.dropCaptcha();
    // A search belongs to the account that started it.
    this.matchmaker?.abandon();
    this.showLinkError();
    if (!user) {
      this.closeGame();
      this.board.clearOnlineGame();
      this.board.showAccount(null);
      this.showSignInForm();
      return;
    }
    if (this.backend!.inPasswordRecovery()) {
      // The reset link signed the player in; a new password comes first.
      this.closeGame();
      this.board.clearOnlineGame();
      this.view.showSetPassword(user.email);
      return;
    }
    if (user.needsUsername) {
      // A new Google account: its public name comes first.
      await this.loadProfiles([user.id], true).catch(() => {});
      this.view.showChooseUsername(this.profiles.get(user.id)?.username ?? null);
      return;
    }
    void this.refreshAccount();
    const invite = this.pendingInvite;
    if (invite) {
      this.pendingInvite = null;
      history.replaceState(null, '', location.pathname);
      await this.joinGame(invite);
      return;
    }
    const remembered = readCurrentGame();
    if (remembered && !this.game) {
      const game = await this.backend!.getGame(remembered).catch(() => null);
      if (game && sideOf(game, user.id) !== null && (game.status === 'waiting' || game.status === 'active')) {
        await this.openGame(game);
        return;
      }
      saveCurrentGame(null);
    }
    if (this.game) this.renderGame();
    else await this.showLobby();
  }

  // ---------------------------------------------------------------- OnlineActions (from the view)

  /** Signs in with email and password; the auth listener then shows the lobby. */
  signIn(email: string, password: string): void {
    const token = this.captchaToken();
    if (token === null) return;
    this.view.setMessage('Signing in…');
    this.backend!.signIn(email, password, token).then(() => this.view.setMessage(null), (err) => this.fail(err));
  }

  /** Creates an account; signs straight in unless the project requires email confirmation. */
  signUp(email: string, password: string, username: string): void {
    const token = this.captchaToken();
    if (token === null) return;
    this.view.setMessage('Creating your account…');
    this.backend!.signUp(email, password, username, token).then((mustConfirm) => {
      this.view.setMessage(mustConfirm ? 'Check your email and click the link to finish creating your account.' : null);
    }, (err) => this.fail(err));
  }

  /** Signs out; the auth listener shows the sign-in form. */
  signOut(): void {
    this.matchmaker?.abandon();
    this.closeGame();
    saveCurrentGame(null);
    this.backend!.signOut().catch((err) => this.fail(err));
  }

  /**
   * Signs in with Google. On the website the page leaves for Google and
   * reloads signed in; in the app the phone's sheet opens and the auth
   * listener moves on once Supabase accepts its token.
   */
  signInWithGoogle(): void {
    this.view.setMessage('Opening Google…');
    this.backend!.signInWithGoogle().then(() => this.afterProviderSignIn(), (err) => this.providerFailed(err));
  }

  /** Signs in with Apple, the same way as signInWithGoogle. */
  signInWithApple(): void {
    this.view.setMessage('Opening Apple…');
    this.backend!.signInWithApple().then(() => this.afterProviderSignIn(), (err) => this.providerFailed(err));
  }

  /** Clears the "Opening …" note once the app's sheet has signed the player in (the website has already left). */
  private afterProviderSignIn(): void {
    if (isNativeApp()) this.view.setMessage(null);
  }

  /** Reports a failed provider sign-in; closing the sheet is not an error. */
  private providerFailed(err: unknown): void {
    if (err instanceof SignInCancelled) this.view.setMessage(null);
    else this.fail(err, 'Sign-in did not work. Please try again.');
  }

  /** Deletes the account; the auth listener then shows the signed-out form. */
  deleteAccount(): void {
    this.matchmaker?.abandon();
    this.closeGame();
    saveCurrentGame(null);
    this.view.setMessage('Deleting your account…');
    this.backend!.deleteAccount().then(
      () => this.view.setMessage('Your account has been deleted.'),
      (err) => {
        this.fail(err);
        void this.showLobby();
      },
    );
  }

  /** Saves the username a new Google account chose, then carries on as after any sign-in. */
  chooseUsername(username: string): void {
    this.view.setMessage('Saving…');
    this.backend!.chooseUsername(username).then(async () => {
      this.view.setMessage(null);
      await this.loadProfiles([this.backend!.user()!.id], true).catch(() => {});
      await this.enter(this.backend!.user());
    }, (err) => this.fail(err));
  }

  /** Switches the signed-out card to the "forgot your password?" form. */
  openForgotPassword(email: string): void {
    this.dropCaptcha();
    this.view.setMessage(null);
    const slot = this.view.showForgotPassword(email, Boolean(this.config.turnstileSiteKey));
    if (slot) void this.mountCaptcha(slot, 'reset');
  }

  /** Switches the signed-out card back to the sign-in form. */
  openSignIn(): void {
    this.dropCaptcha();
    this.view.setMessage(null);
    this.showSignInForm();
  }

  /**
   * Emails a reset link. The reply is the same whether or not the address
   * has an account, so the form cannot be used to find out who plays here.
   */
  requestPasswordReset(email: string): void {
    const token = this.captchaToken();
    if (token === null) return;
    this.view.setMessage('Sending…');
    this.backend!.requestPasswordReset(email, token).then(() => {
      this.view.setMessage(`If an account uses ${email}, a reset link is on its way. It can take a minute; check your spam folder too.`);
    }, (err) => this.fail(err));
  }

  /** Saves the new password, then carries on to the lobby, signed in. */
  setNewPassword(password: string): void {
    this.view.setMessage('Saving…');
    this.backend!.updatePassword(password).then(() => {
      this.view.setMessage('Your password has been changed.');
      void this.enter(this.backend!.user());
    }, (err) => this.fail(err));
  }

  /** Abandons the reset: signs out the session the link opened (the old password still works). */
  cancelPasswordReset(): void {
    this.view.setMessage(null);
    this.backend!.signOut().catch((err) => this.fail(err));
  }

  /** Creates a casual game or a ranked match, playing `side` first, and shows its invite link. */
  createGame(side: Player, mode: GameMode): void {
    const busy = mode === 'ranked' ? 'Creating a ranked match…' : 'Creating a game…';
    void this.request({ action: 'create', side, mode }, busy).then((g) => g && this.openGame(g));
  }

  /** Starts looking for an opponent for `mode` and shows the search. */
  findOpponent(mode: GameMode): void {
    if (!this.matchmaker) return;
    this.view.setMessage(null);
    this.view.showSearch({ mode, rating: null, waitedMs: 0, range: null });
    this.matchmaker.start(mode);
  }

  /** Cancels the search; if a pairing got there first, opens that game instead. */
  cancelSearch(): void {
    if (!this.matchmaker) return;
    this.view.setMessage('Cancelling…');
    this.matchmaker.cancel().then(async (game) => {
      if (!game) {
        this.view.setMessage(null);
        await this.showLobby();
        return;
      }
      await this.openGame(game);
      this.view.setMessage('An opponent was found just before you cancelled.');
    }, (err) => {
      this.fail(err);
      void this.showLobby();
    });
  }

  /** Joins a game by invite code (or rejoins one you are already in). */
  async joinGame(rawCode: string): Promise<void> {
    const code = normalizeCode(rawCode);
    if (!code) {
      this.view.setMessage('Invite codes are 6 letters and digits.', 'error');
      if (!this.game) await this.showLobby();
      return;
    }
    const game = await this.request({ action: 'join', code }, 'Joining…');
    if (game) await this.openGame(game);
    else if (!this.game) await this.showLobby();
  }

  /** Opens one of your unfinished games from the lobby. */
  resumeGame(gameId: string): void {
    this.view.setMessage('Opening…');
    this.backend!.getGame(gameId).then((g) => {
      this.view.setMessage(null);
      if (g) void this.openGame(g);
    }, (err) => this.fail(err));
  }

  /** Opens a finished game exactly as it is, without jumping to its match's current game. */
  openPastGame(gameId: string): void {
    this.view.setMessage('Opening…');
    this.backend!.getGame(gameId).then((g) => {
      this.view.setMessage(null);
      if (g) void this.openGame(g, true);
    }, (err) => this.fail(err));
  }

  // ---------------------------------------------------------------- rematches

  /** Offers a rematch of the finished game on screen, then shows the offer (or the game, if the opponent had offered first). */
  offerRematch(): void {
    if (!this.game) return;
    void this.request({ action: 'rematch', gameId: this.game.id }, 'Offering a rematch…').then((g) => g && this.openGame(g));
  }

  /** Accepts rematch offer `gameId` and opens the game it starts. */
  acceptRematch(gameId: string): void {
    void this.request({ action: 'accept', gameId }, 'Starting the rematch…').then((g) => g && this.openGame(g));
  }

  /** Declines rematch offer `gameId`; the card then says so. */
  declineRematch(gameId: string): void {
    void this.request({ action: 'cancel', gameId }, 'Declining…').then((g) => {
      if (!g) return;
      if (this.game?.id === g.id) this.applyGame(g);
      else if (this.rematch?.id === g.id) {
        this.rematch = g;
        this.renderGame();
      }
    });
  }

  /**
   * Follows the rematch offered after the finished game on screen, so the
   * card shows it as it is answered. When an offer seen waiting starts, both
   * players are taken to it (the one who accepted is already on their way);
   * one that had already started, like a past game opened for review, is only
   * offered as a button.
   */
  private followRematch(game: OnlineGame): void {
    if (!game.rematch_game || this.rematchId === game.rematch_game || !this.backend) return;
    this.stopWatchingRematch?.();
    const id = game.rematch_game;
    this.rematchId = id;
    this.rematch = null;
    this.stopWatchingRematch = this.backend.watch(id, (g) => {
      if (this.game?.rematch_game !== g.id) return;
      const wasWaiting = this.rematch?.status === 'waiting';
      this.rematch = g;
      if (wasWaiting && g.status === 'active' && sideOf(g, this.backend?.user()?.id) !== null) void this.openGame(g);
      else this.renderGame();
    });
  }

  // ---------------------------------------------------------------- reviewing finished games

  /** Shows the finished game on screen as it stood after `ply` half-moves. */
  reviewTo(ply: number): void {
    const game = this.game;
    if (!game || game.status !== 'finished') return;
    const to = Math.max(0, Math.min(game.moves.length, ply));
    this.reviewPly = to === game.moves.length ? null : to;
    this.board.showOnlineGame(this.seat(), this.shownMoves(), true);
    this.renderGame();
  }

  /** The moves the board shows: all of them, or the first `reviewPly` while stepping through a finished game. */
  private shownMoves(): Move[] {
    const moves = this.game?.moves ?? [];
    return this.reviewPly === null ? moves : moves.slice(0, this.reviewPly);
  }

  /** Loads the games of `game`'s ranked match once it is over, for switching between them. */
  private async loadMatchGames(game: OnlineGame): Promise<void> {
    if (!game.match_id || !this.backend || this.matchGames.some((g) => g.id === game.id)) return;
    const games = await this.backend.matchGames(game.match_id).catch(() => []);
    if (this.game?.id !== game.id) return;
    this.matchGames = games.filter((g) => g.status === 'finished' && g.match_game !== null)
      .map((g) => ({ id: g.id, number: g.match_game! }));
    this.renderGame();
  }

  /** Cancels the waiting game on screen. */
  cancelGame(): void {
    if (!this.game) return;
    void this.request({ action: 'cancel', gameId: this.game.id }, 'Cancelling…').then((g) => {
      if (g) this.backToLobby();
    });
  }

  /** Resigns the game on screen; `wholeMatch` concedes its ranked match too. */
  resign(wholeMatch: boolean): void {
    if (!this.game) return;
    const req: GameRequest = wholeMatch ? { action: 'resign', gameId: this.game.id, match: true } : { action: 'resign', gameId: this.game.id };
    void this.request(req, wholeMatch ? 'Conceding the match…' : 'Resigning…').then((g) => g && this.applyGame(g));
  }

  /** Opens the next game of the ranked match on screen, once the server has created it. */
  openNextGame(): void {
    const next = this.game?.next_game;
    if (next) this.resumeGame(next);
  }

  /** Leaves the game screen (the game itself continues) and shows the lobby. */
  backToLobby(): void {
    this.closeGame();
    saveCurrentGame(null);
    this.board.clearOnlineGame();
    void this.showLobby();
    void this.refreshLeaderboard();
  }

  // ---------------------------------------------------------------- moves (from the board)

  /**
   * Sends the local player's half-move. `seq` is the number of half-moves
   * before it. Sends are queued so a sow never overtakes its placement. If
   * the server refuses, the game is reloaded from the server.
   */
  sendMove(move: Move, seq: number): void {
    const game = this.game;
    if (!game || !this.backend) return;
    const backend = this.backend;
    this.sendQueue = this.sendQueue.then(async () => {
      if (this.game?.id !== game.id) return;
      try {
        this.applyGame(await backend.send({ action: 'move', gameId: game.id, seq, move }));
      } catch (err) {
        this.fail(err, 'Your move was not accepted.');
        const fresh = await backend.getGame(game.id).catch(() => null);
        if (fresh && this.game?.id === fresh.id) this.applyGame(fresh, true);
      }
    });
  }

  // ---------------------------------------------------------------- game state

  /**
   * Puts `game` on the board and follows it live. An earlier, finished game
   * of a ranked match that has moved on (e.g. opened from an old invite link)
   * is skipped in favour of the match's current game, unless `exact` (a
   * past game opened for review).
   */
  private async openGame(game: OnlineGame, exact = false): Promise<void> {
    if (!this.active) return;
    if (!exact) game = await this.currentGameOf(game);
    this.closeGame();
    this.game = null;
    this.match = null;
    saveCurrentGame(game.id);
    this.view.setMessage(null);
    this.applyGame(game, true);
    this.stopWatching = this.backend!.watch(game.id, (g) => this.applyGame(g));
    this.clockTimer = setInterval(() => this.tickClock(), 1000);
  }

  /** Stops following the current game. */
  private closeGame(): void {
    this.stopWatching?.();
    this.stopWatching = null;
    if (this.clockTimer !== null) clearInterval(this.clockTimer);
    this.clockTimer = null;
    this.activity?.follow(null);
    this.clearIdleWarning();
    this.stopWatchingRematch?.();
    this.stopWatchingRematch = null;
    this.rematch = null;
    this.rematchId = null;
    this.reviewPly = null;
    this.matchGames = [];
    this.game = null;
    this.match = null;
  }

  /** The current game of `game`'s ranked match if `game` is an earlier one that has ended, else `game` itself. */
  private async currentGameOf(game: OnlineGame): Promise<OnlineGame> {
    if (game.status !== 'finished' || !game.next_game || !game.match_id || !this.backend) return game;
    const match = await this.backend.getMatch(game.match_id).catch(() => null);
    if (!match?.current_game || match.current_game === game.id) return game;
    return (await this.backend.getGame(match.current_game).catch(() => null)) ?? game;
  }

  /**
   * Loads the ranked match of the game on screen and redraws the card. Called
   * when a ranked game opens and again when it ends, since ending a game is
   * what changes the match (in the same database transaction).
   */
  private async refreshMatch(game: OnlineGame): Promise<void> {
    if (!game.match_id || !this.backend) return;
    const match = await this.backend.getMatch(game.match_id).catch(() => null);
    if (!match || this.game?.match_id !== match.id) return;
    this.match = match;
    await this.loadProfiles([match.player_a, match.player_b]);
    this.renderGame();
  }

  /**
   * Updates both clocks in the card and, once the player to move has run
   * out of time (plus the server's grace period), asks the server to end the
   * game on time. Both players' browsers ask, so the game ends even if one of
   * them has left; the server checks the clock itself and refuses early asks.
   */
  private tickClock(): void {
    const game = this.game;
    const backend = this.backend;
    if (!game || !backend || game.status !== 'active') {
      this.view.showClock(null);
      this.activity?.follow(null);
      this.clearIdleWarning();
      return;
    }
    const now = Date.now();
    this.view.showClock({
      msLeft: [timeLeft(game, 0, now), timeLeft(game, 1, now)],
      toMove: game.to_move,
      yours: game.to_move === this.side(),
      startsInMs: clockStartsInMs(game, now),
    });
    const side = this.side();
    if (side === null) return;
    this.activity?.follow(game.id);
    this.checkPresence(game, side, now);
    if (!turnTimedOut(game, now) || now - this.lastTimeoutClaim < 5000) return;
    this.lastTimeoutClaim = now;
    // Quiet on failure: the server may see a slightly different clock, and we try again shortly.
    backend.send({ action: 'timeout', gameId: game.id }).then((g) => this.applyGame(g), () => {});
  }

  /**
   * Players who leave (see presence.ts). On your own turn: warns you once you
   * have not touched the page for a while. On your opponent's turn: once it
   * has run long enough that they may have left, asks the server every few
   * seconds to end the game in your favour; the server checks their activity
   * and refuses while they are still there.
   */
  private checkPresence(game: OnlineGame, side: Player, now: number): void {
    if (game.to_move === side) {
      const idle = now - Math.max(Date.parse(game.turn_started_at), this.activity?.lastActiveAt ?? now);
      if (idle >= IDLE_WARNING_MS) {
        const left = Math.max(0, Math.ceil((IDLE_LIMIT_MS - idle) / 1000));
        this.idleWarning = true;
        this.view.setMessage(`Still there? Move the mouse or tap the board. In ${left} s you will be counted as having left`
          + (game.mode === 'ranked' ? ' and lose the match.' : ' and lose the game.'), 'error');
      } else {
        this.clearIdleWarning();
      }
      return;
    }
    this.clearIdleWarning();
    if (!mayHaveLeft(game, now) || now - this.lastAbandonClaim < 10_000 || !this.backend) return;
    this.lastAbandonClaim = now;
    // Quiet on refusal: the opponent is still there, and we ask again shortly.
    this.backend.send({ action: 'abandon', gameId: game.id }).then((g) => this.applyGame(g), () => {});
  }

  /** Hides the "are you still there?" warning if it is showing. */
  private clearIdleWarning(): void {
    if (!this.idleWarning) return;
    this.idleWarning = false;
    this.view.setMessage(null);
  }

  /**
   * Accepts a snapshot of the current game from any source (request reply,
   * live update, reload) if it is newer than what we have, then updates the
   * board and the card. `force` makes the board match it exactly.
   */
  private applyGame(next: OnlineGame, force = false): void {
    const prev = this.game;
    if (!this.active || (prev && prev.id !== next.id)) return;
    if (!force && !isNewer(next, prev)) return;
    // Live updates and table reads carry no invite code; keep the one we have.
    if (!next.code && prev?.code) next = { ...next, code: prev.code };
    this.game = next;
    const justEnded = prev?.status === 'active' && next.status === 'finished';
    // A ranked game's match changes when a game of it ends; load it then, and when the game first opens.
    if (next.match_id && (justEnded || !this.match)) void this.refreshMatch(next);

    if (next.status === 'finished') {
      this.followRematch(next);
      if (next.match_id) void this.loadMatchGames(next);
    }

    void this.loadProfiles([next.dark, next.light, next.invited]).then((changed) => {
      if (!changed || this.game?.id !== next.id) return;
      this.renderGame();
      this.board.showOnlineGame(this.seat(), this.shownMoves());
    });
    this.board.showOnlineGame(this.seat(), this.shownMoves(), force);
    this.renderGame();
    this.tickClock();

    if (justEnded) {
      // The rules engine knows nothing of resignations or turn clocks, so announce those here.
      const reason = next.result?.reason;
      if (next.result && (reason === 'resign' || reason === 'timeout' || reason === 'abandon')) {
        const players = this.players();
        this.board.showResult(next.result.winner === this.side() ? 'You win' : `${PLAYER_NAMES[next.result.winner ?? 0]} wins`,
          describeEnd(next, this.side(), players));
      }
      void this.refreshLeaderboard();
      void this.refreshAccount();
      if (this.backend) this.board.rewardsMayHaveChanged(this.backend);
    }
  }

  /**
   * The signed-in player equipped another flair or title (on the Rewards
   * tab): reloads their profile and redraws the lobby or game card with it.
   */
  async profileChanged(): Promise<void> {
    const me = this.backend?.user();
    if (!me || !this.active) return;
    await this.loadProfiles([me.id], true);
    if (this.game) this.renderGame();
    else await this.showLobby();
  }

  /** Reloads the signed-in player's profile and shows their name and rating in the header. */
  private async refreshAccount(): Promise<void> {
    const me = this.backend?.user();
    if (!me) return;
    await this.loadProfiles([me.id], true);
    const mine = this.profiles.get(me.id);
    if (mine && this.backend?.user()?.id === me.id) this.board.showAccount(mine.username, formatRating(mine.rating, mine.games_played));
  }

  /** The local player's side in the current game, or null. */
  private side(): Player | null {
    return this.game ? sideOf(this.game, this.backend?.user()?.id) : null;
  }

  /**
   * Profiles of the current game's Dark and Light players, where known. A
   * waiting rematch offer shows the invited player in the seat kept for them.
   */
  private players(): [Profile | null, Profile | null] {
    const g = this.game;
    const get = (id: string | null | undefined) => (id ? this.profiles.get(id) ?? null : null);
    const invited = g?.status === 'waiting' ? g.invited : null;
    return [get(g?.dark ?? invited), get(g?.light ?? invited)];
  }

  /** The seat description handed to the board. */
  private seat(): OnlineSeat {
    const [dark, light] = this.players();
    return {
      side: this.side(),
      canPlay: this.game?.status === 'active',
      ended: this.game?.status === 'finished' || this.game?.status === 'aborted',
      names: [dark?.username ?? null, light?.username ?? null],
    };
  }

  /** Redraws the in-game card. */
  private renderGame(): void {
    const game = this.game;
    if (!game || !this.active) return;
    this.view.showGame({
      game,
      side: this.side(),
      players: this.players(),
      inviteUrl: inviteUrl(game.code),
      match: this.matchModel(),
      rematch: rematchState(game, this.rematch, this.backend?.user()?.id),
      review: game.status === 'finished' ? { ply: this.reviewPly ?? game.moves.length, total: game.moves.length } : null,
      matchGames: this.matchGames,
    });
  }

  /** The match shown with the current game: its row, the players' names by role, and the local player's role. */
  private matchModel(): MatchModel | null {
    const match = this.match;
    if (!match || match.id !== this.game?.match_id) return null;
    const name = (id: string | null) => (id ? this.profiles.get(id)?.username ?? null : null);
    return { match, names: [name(match.player_a), name(match.player_b)], role: roleOf(match, this.backend?.user()?.id) };
  }

  /** Shows the lobby with fresh profile and open-games data. */
  private async showLobby(): Promise<void> {
    const backend = this.backend;
    const me = backend?.user();
    if (!backend || !me || !this.active) return;
    this.view.showLobby({ profile: this.profiles.get(me.id) ?? null, openGames: [], recent: [] });
    try {
      const [games, finished] = await Promise.all([backend.myOpenGames(OPEN_GAMES_LIMIT), backend.myFinishedGames(RECENT_GAMES_SCAN)]);
      const entries = recentEntries(finished, RECENT_GAMES_LIMIT);
      const matches = await backend.getMatches(entries.flatMap((g) => (g.match_id ? [g.match_id] : [])));
      await this.loadProfiles([me.id, ...[...games, ...entries].flatMap((g) => [g.dark, g.light, g.created_by])], true);
      if (this.game || !this.active) return;
      const names = new Map([...this.profiles.values()].map((p) => [p.id, p.username]));
      const matchById = new Map(matches.map((m) => [m.id, m]));
      this.view.showLobby({
        profile: this.profiles.get(me.id) ?? null,
        openGames: games.map((game) => {
          const side = sideOf(game, me.id);
          // A rematch offer made to us has no seat for us yet: the opponent is whoever offered it.
          const oppId = side === null ? game.created_by : side === 0 ? game.light : game.dark;
          return {
            game,
            opponent: oppId ? names.get(oppId) ?? null : null,
            yourTurn: game.status === 'active' && game.to_move === side,
            offeredToYou: side === null && game.invited === me.id,
          };
        }),
        recent: entries.flatMap((g) => toRecentItem(g, g.match_id ? matchById.get(g.match_id) ?? null : null, me.id, names) ?? []),
      });
    } catch (err) {
      this.fail(err);
    }
  }

  /** Reloads the leaderboard card. */
  private async refreshLeaderboard(): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    try {
      this.view.showLeaderboard(await backend.leaderboard(LEADERBOARD_SIZE), backend.user()?.id ?? null);
    } catch {
      /* the leaderboard is optional; ignore transient failures */
    }
  }

  /** Fetches profiles not yet cached (or all, with `refresh`). Resolves true if anything new arrived. */
  private async loadProfiles(ids: (string | null)[], refresh = false): Promise<boolean> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id && (refresh || !this.profiles.has(id))))];
    if (wanted.length === 0 || !this.backend) return false;
    const found = await this.backend.profiles(wanted).catch(() => []);
    for (const p of found) this.profiles.set(p.id, p);
    return found.length > 0;
  }

  // ---------------------------------------------------------------- helpers

  /** Sends a request, showing `busyText` meanwhile; returns the game, or null after showing the error. */
  private async request(req: GameRequest, busyText: string): Promise<OnlineGame | null> {
    this.view.setMessage(busyText);
    try {
      const game = await this.backend!.send(req);
      this.view.setMessage(null);
      return game;
    } catch (err) {
      this.fail(err);
      return null;
    }
  }

  // ---------------------------------------------------------------- human check

  /** Shows the sign-in form (with the human check when configured). */
  private showSignInForm(): void {
    const hint = this.pendingInvite ? 'Sign in or create an account to join the game you were invited to.' : null;
    const slot = this.view.showSignedOut(hint, Boolean(this.config.turnstileSiteKey), this.providers);
    if (slot) void this.mountCaptcha(slot, 'auth');
  }

  /**
   * If the page was opened from an email link that failed (expired or
   * already used), says so, and tidies the error out of the address bar.
   */
  private showLinkError(): void {
    const message = this.backend?.takeLinkError();
    if (!message) return;
    history.replaceState(null, '', withoutAuthParams(location.href));
    this.view.setMessage(message, 'error');
  }

  /**
   * Loads Turnstile and draws the check into a form's `slot`. `action` labels
   * the check in Cloudflare's analytics ('auth' for sign-in, 'reset' for
   * password reset emails).
   */
  private async mountCaptcha(slot: HTMLElement, action: 'auth' | 'reset'): Promise<void> {
    const siteKey = this.config.turnstileSiteKey;
    if (!siteKey) return;
    try {
      const api = await loadTurnstile();
      // The form may have been replaced while the script loaded.
      if (!slot.isConnected) return;
      this.dropCaptcha();
      this.captcha = new Captcha(api, slot, siteKey, action, (status) => this.view.setCaptchaStatus(status));
    } catch {
      this.view.setCaptchaStatus('error');
    }
  }

  /** Removes the human check, if one is showing. */
  private dropCaptcha(): void {
    this.captcha?.remove();
    this.captcha = null;
  }

  /**
   * The token to send with a sign-in attempt: undefined when no check is
   * configured, the fresh token when there is one (the check then restarts,
   * because tokens work once), or null after telling the player to finish it.
   */
  private captchaToken(): string | undefined | null {
    if (!this.config.turnstileSiteKey) return undefined;
    const token = this.captcha?.take() ?? null;
    if (token === null) this.view.setMessage('Please complete the "are you human?" check first.', 'error');
    return token;
  }

  /** Shows an error message in the card. */
  private fail(err: unknown, fallback = 'Something went wrong.'): void {
    console.error(err);
    this.view.setMessage(err instanceof OnlineError ? err.message : fallback, 'error');
  }
}

/**
 * The shareable link for an invite code (this page with ?game=CODE; the
 * public website when playing in the app), or null while the code is unknown.
 */
function inviteUrl(code: string): string | null {
  return code ? `${shareableBase(location.href)}?game=${code}` : null;
}

/** Reads the remembered current game id. */
function readCurrentGame(): string | null {
  return readSaved(CURRENT_GAME_KEY);
}

/** Remembers (or forgets, with null) the current game id. */
function saveCurrentGame(id: string | null): void {
  writeSaved(CURRENT_GAME_KEY, id || null);
}
