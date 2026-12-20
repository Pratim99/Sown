/**
 * Notices whether the player is using the page (mouse, touch, keys, wheel or
 * scrolling) and reports it to the server while they are seated in an active
 * online game, at most every ACTIVITY_REPORT_MS (see src/shared/presence.ts).
 * A player who stops using the page, or closes it, stops reporting; once
 * they have been idle for 2 minutes in their own turn, their opponent may
 * end the game.
 *
 * No DOM of its own: the OnlineCoordinator says which game to report for
 * and asks how long the player has been idle, to warn them in time.
 */
import { ACTIVITY_REPORT_MS } from '../../shared/presence';

/** The page events that count as using the page. */
const ACTIVITY_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

/** Watches for activity and reports it for one game at a time. */
export class ActivityWatcher {
  /** When the player last used the page (ms). */
  private lastActivity = Date.now();
  /** When activity was last reported to the server (ms), so reports stay at most ACTIVITY_REPORT_MS apart. */
  private lastReport = 0;
  /** The game being reported for, or null while not seated in an active game. */
  private gameId: string | null = null;
  /** Records activity and reports it if a report is due. */
  private readonly onActivity = () => {
    this.lastActivity = Date.now();
    this.reportIfDue();
  };

  /** Creates a watcher that sends reports through `report` (which should swallow its own errors). */
  constructor(private readonly report: (gameId: string) => void) {
    for (const type of ACTIVITY_EVENTS) addEventListener(type, this.onActivity, { passive: true, capture: true });
  }

  /** Starts reporting for `gameId` (the player is seated and it is active), or stops with null. */
  follow(gameId: string | null): void {
    if (gameId === this.gameId) return;
    this.gameId = gameId;
    this.lastReport = 0;
    // Opening a game is itself using the page.
    if (gameId) this.onActivity();
  }

  /** When the player last used the page (ms). */
  get lastActiveAt(): number {
    return this.lastActivity;
  }

  /** Sends a report if following a game and the last one is old enough. */
  private reportIfDue(): void {
    const now = Date.now();
    if (!this.gameId || now - this.lastReport < ACTIVITY_REPORT_MS) return;
    this.lastReport = now;
    this.report(this.gameId);
  }
}
