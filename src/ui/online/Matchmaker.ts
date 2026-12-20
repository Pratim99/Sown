/**
 * The browser side of matchmaking ("Find opponent"): keeps one search for an
 * opponent going until the server pairs the player or the player cancels.
 *
 * While searching it checks in with the server every few seconds (which
 * keeps the player's place and lets the server try pairing again with a wider
 * rating range), listens on the player's private queue channel so a pairing
 * made by the other player's request is picked up at once, and ticks the
 * on-screen timer every second. If the page closes mid-search it leaves the
 * queue with a request that outlives the page.
 *
 * No DOM of its own: it reports to the OnlineCoordinator through callbacks.
 */
import type { OnlineBackend, SeekReply } from '../../online/backend';
import type { GameMode } from '../../shared/match';
import { HEARTBEAT_MS, ratingRange } from '../../shared/matchmaking';
import type { OnlineGame } from '../../shared/protocol';
import type { SearchModel } from './OnlineView';

/** What the matchmaker tells its owner. */
export interface MatchmakerEvents {
  /** The search's state changed (or a second passed); redraw it. */
  onStatus(model: SearchModel): void;
  /** The player was paired: here is the game. The search is over. */
  onGame(game: OnlineGame): void;
  /** A request failed and the search was stopped. */
  onError(err: unknown): void;
}

/** One search for an opponent at a time, for one signed-in backend. */
export class Matchmaker {
  /** The search in progress, or null. */
  private search: { mode: GameMode; startedAt: number; rating: number | null; range: number | null } | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private stopWatching: (() => void) | null = null;
  /** True while a check-in is on its way, so check-ins never overlap. */
  private checking = false;
  /** Leaves the queue if the page is closed or navigated away mid-search. */
  private readonly onPageHide = () => this.backend.unseekOnExit();

  /** Creates a matchmaker that talks to `backend` and reports through `events`. */
  constructor(private readonly backend: OnlineBackend, private readonly events: MatchmakerEvents) {}

  /** True while a search is in progress. */
  get searching(): boolean {
    return this.search !== null;
  }

  /** Starts looking for an opponent for `mode` (does nothing if a search is already running). */
  start(mode: GameMode): void {
    if (this.search) return;
    this.search = { mode, startedAt: Date.now(), rating: null, range: mode === 'ranked' ? ratingRange(0) : null };
    this.events.onStatus(this.model());
    this.stopWatching = this.backend.watchQueue(() => void this.checkIn());
    this.heartbeat = setInterval(() => void this.checkIn(), HEARTBEAT_MS);
    this.ticker = setInterval(() => this.tick(), 1000);
    addEventListener('pagehide', this.onPageHide);
    void this.checkIn();
  }

  /**
   * Cancels the search and leaves the queue. Resolves to the game if the
   * server had already paired the player (they should be taken to it),
   * otherwise to null.
   */
  async cancel(): Promise<OnlineGame | null> {
    if (!this.search) return null;
    this.stop();
    const reply = await this.backend.unseek();
    return 'game' in reply ? reply.game : null;
  }

  /**
   * Ends the search on this page (signing out, leaving online play) and asks
   * the server to drop the player's place without waiting for the answer.
   */
  abandon(): void {
    if (!this.search) return;
    this.stop();
    this.backend.unseek().catch(() => {});
  }

  /** Checks in with the server: keeps the place, tries pairing, and hands over the game once paired. */
  private async checkIn(): Promise<void> {
    const search = this.search;
    if (!search || this.checking) return;
    this.checking = true;
    let reply: SeekReply;
    try {
      reply = await this.backend.seek(search.mode);
    } catch (err) {
      if (this.search === search) {
        this.stop();
        this.events.onError(err);
      }
      return;
    } finally {
      this.checking = false;
    }
    if (this.search !== search) return;
    if ('game' in reply) {
      this.stop();
      this.events.onGame(reply.game);
    } else if (reply.seeking) {
      search.rating = reply.seeking.rating;
      search.range = reply.seeking.range;
      this.events.onStatus(this.model());
    }
  }

  /** Redraws the timer; between check-ins the ranked range is worked out locally, as the server would. */
  private tick(): void {
    const search = this.search;
    if (!search) return;
    if (search.mode === 'ranked') search.range = ratingRange(Date.now() - search.startedAt);
    this.events.onStatus(this.model());
  }

  /** What the search screen shows now. */
  private model(): SearchModel {
    const s = this.search!;
    return { mode: s.mode, rating: s.rating, waitedMs: Date.now() - s.startedAt, range: s.range };
  }

  /** Stops the timers and the queue channel and forgets the search. */
  private stop(): void {
    this.search = null;
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    if (this.ticker !== null) clearInterval(this.ticker);
    this.heartbeat = null;
    this.ticker = null;
    this.stopWatching?.();
    this.stopWatching = null;
    removeEventListener('pagehide', this.onPageHide);
  }
}
