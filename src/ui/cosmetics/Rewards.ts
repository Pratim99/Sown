/**
 * The page's single source of truth for cosmetic rewards: the player's
 * counters, which items they own and which flair and title they show.
 *
 * Signed in, everything comes from the database (online games and ranked
 * matches are counted there by triggers; games against the computer are
 * reported with recordBotGame). As a guest, computer games are counted in
 * this browser (cosmetics/guestProgress) and added to the account the first
 * time the player signs in.
 *
 * Whenever something new unlocks, the `onUnlocked` callback receives the new
 * item ids (the page shows the "Unlocked!" card), and every subscriber is
 * told the state changed (the Rewards page redraws).
 *
 * supabase-js is only loaded when there is a saved session or the player
 * signs in, so guests who never go online pay nothing for it.
 */
import type { AiLevel } from '../../ai/client';
import { emptyStats, type CosmeticKind, type RewardStats } from '../../cosmetics/catalog';
import { addGuestGame, clearGuestProgress, guestStats, hasGuestProgress, readGuestProgress } from '../../cosmetics/guestProgress';
import { earnedIds, newlyEarned } from '../../cosmetics/progress';
import { OnlineError, loadBackend, type OnlineBackend } from '../../online/backend';
import { savedAccountName, type OnlineConfig } from '../../online/config';

/** Everything the Rewards page draws. */
export interface RewardsState {
  /** True when the numbers come from a signed-in account. */
  signedIn: boolean;
  /** The signed-in player's username, once loaded. */
  name: string | null;
  /** True until the first load has finished. */
  loading: boolean;
  stats: RewardStats;
  /** Ids of every item the player owns. */
  owned: ReadonlySet<string>;
  /** The equipped flair and title (item ids), or null for none. */
  equipped: { flair: string | null; title: string | null };
  /** A message about the last failed request, or null. */
  error: string | null;
}

/** Delay before a returning signed-in player's rewards are checked, so start-up stays fast. */
const STARTUP_CHECK_DELAY_MS = 2500;

/** Keeps the player's rewards and tells the page when they change. */
export class Rewards {
  /** Called with the ids of newly unlocked items, in catalog order. */
  onUnlocked: (ids: string[]) => void = () => {};

  private current: RewardsState;
  private readonly listeners = new Set<(state: RewardsState) => void>();
  /** The online backend once loaded (null for guests without a saved session). */
  private backend: OnlineBackend | null = null;
  /** The id of the account the state belongs to, to notice sign-in, sign-out and account switches. */
  private accountId: string | null = null;
  /** The refresh in flight, so overlapping requests share one. */
  private refreshing: Promise<void> | null = null;

  /**
   * Starts with the guest counters of this browser. With a saved session,
   * the account's rewards load shortly after start-up (and any unlock not
   * yet shown, e.g. from a game finished on another device, is announced).
   */
  constructor(private readonly config: OnlineConfig | null) {
    const stats = guestStats(readGuestProgress());
    this.current = { signedIn: false, name: null, loading: false, stats, owned: earnedIds(stats), equipped: { flair: null, title: null }, error: null };
    if (config && savedAccountName(config) !== null) {
      this.current = { ...this.current, loading: true };
      setTimeout(() => void this.refresh(), STARTUP_CHECK_DELAY_MS);
    }
  }

  /** The latest state. */
  get state(): RewardsState {
    return this.current;
  }

  /** Calls `listener` on every change; returns a function that stops it. */
  subscribe(listener: (state: RewardsState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Reloads the rewards: from the account when someone is signed in
   * (bringing over guest progress first, once), otherwise from this
   * browser. Announces unlocks the player has not been shown yet.
   */
  refresh(): Promise<void> {
    this.refreshing ??= this.load().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  /** A game against the computer at `level` ended; `won` if the human won. Counts it and announces unlocks. */
  async botGameFinished(level: AiLevel, won: boolean): Promise<void> {
    const backend = await this.signedInBackend();
    if (!backend) {
      const before = this.current.stats;
      const stats = guestStats(addGuestGame(level, won));
      this.set({ signedIn: false, loading: false, stats, owned: earnedIds(stats), error: null });
      this.announce(newlyEarned(before, stats));
      return;
    }
    try {
      await backend.recordBotGame(level, won);
    } catch (err) {
      this.set({ error: messageOf(err) });
    }
    await this.refresh();
  }

  /** An online game ended (the database has already counted it); reloads and announces unlocks. */
  onlineGameFinished(): Promise<void> {
    return this.refresh();
  }

  /** Shows `itemId` as the player's flair or title, or clears that slot with null. */
  async equip(kind: CosmeticKind, itemId: string | null): Promise<void> {
    const backend = await this.signedInBackend();
    if (!backend) return;
    try {
      await backend.equip(kind, itemId);
      this.set({ equipped: { ...this.current.equipped, [kind]: itemId }, error: null });
    } catch (err) {
      this.set({ error: messageOf(err) });
    }
  }

  /**
   * Lets the rewards use a backend the online coordinator has just loaded
   * (a player who signed in during this visit), then reloads.
   */
  attach(backend: OnlineBackend): void {
    if (this.backend === backend) return;
    this.backend = backend;
    backend.onAuthChange(() => void this.refresh());
    void this.refresh();
  }

  // ---------------------------------------------------------------- internals

  /** One refresh: see refresh(). */
  private async load(): Promise<void> {
    const backend = await this.signedInBackend();
    if (!backend) {
      const stats = guestStats(readGuestProgress());
      this.set({ signedIn: false, name: null, loading: false, stats, owned: earnedIds(stats), equipped: { flair: null, title: null } });
      return;
    }
    const me = backend.user()!.id;
    try {
      await this.mergeGuest(backend);
      const [snapshot, profiles] = await Promise.all([backend.myRewards(), backend.profiles([me])]);
      if (backend.user()?.id !== me) return;
      const profile = profiles[0];
      this.set({
        signedIn: true, name: profile?.username ?? null, loading: false, error: null,
        stats: snapshot.stats,
        owned: new Set(snapshot.unlocks.keys()),
        equipped: { flair: profile?.flair ?? null, title: profile?.title ?? null },
      });
      const unseen = [...snapshot.unlocks].filter(([, u]) => !u.seen).map(([id]) => id);
      if (unseen.length > 0) {
        this.announce(unseen);
        await backend.markRewardsSeen();
      }
    } catch (err) {
      this.set({ loading: false, error: messageOf(err) });
    }
  }

  /** Adds this browser's guest counters to the account once, then forgets them here. */
  private async mergeGuest(backend: OnlineBackend): Promise<void> {
    const guest = readGuestProgress();
    if (!hasGuestProgress(guest)) return;
    await backend.mergeGuestProgress(guest);
    clearGuestProgress();
  }

  /**
   * The backend when a player is signed in, else null. Loads the backend
   * only if online play is configured and a session is saved (or the
   * backend is already loaded because the player went online). Resets the
   * state when the account changed since the last call.
   */
  private async signedInBackend(): Promise<OnlineBackend | null> {
    if (!this.config) return null;
    if (!this.backend && savedAccountName(this.config) !== null) {
      try {
        this.backend = await loadBackend(this.config);
        this.backend.onAuthChange(() => void this.refresh());
      } catch {
        return null;
      }
    }
    const id = this.backend?.user()?.id ?? null;
    if (id !== this.accountId) {
      this.accountId = id;
      const stats = id ? emptyStats() : guestStats(readGuestProgress());
      this.current = { ...this.current, signedIn: id !== null, name: null, stats, owned: id ? new Set() : earnedIds(stats), equipped: { flair: null, title: null } };
    }
    return id ? this.backend : null;
  }

  /** Hands newly unlocked ids to onUnlocked (if any). */
  private announce(ids: string[]): void {
    if (ids.length > 0) this.onUnlocked(ids);
  }

  /** Merges `patch` into the state and tells every subscriber. */
  private set(patch: Partial<RewardsState>): void {
    this.current = { ...this.current, ...patch };
    for (const listener of this.listeners) listener(this.current);
  }
}

/** A short message for a failed request. */
function messageOf(err: unknown): string {
  return err instanceof OnlineError ? err.message : 'Could not reach the server. Your progress is saved and will show soon.';
}
