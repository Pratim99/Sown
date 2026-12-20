/**
 * Pure helpers that relate a player's stats to the catalog: which items a
 * set of stats has earned, how far along a locked item is, and which items
 * a change of stats just unlocked. Used for guests (whose stats live in the
 * browser) and to draw progress bars for signed-in players.
 */
import { CATALOG, STAT_LABELS, type CosmeticItem, type RewardStats } from './catalog';

/** How far a player is towards one item. */
export interface ItemProgress {
  /** The player's value of the item's stat, capped at the threshold. */
  current: number;
  /** The value that unlocks the item. */
  target: number;
  /** 0 to 1, for a progress bar. */
  fraction: number;
  /** What earns the item, e.g. "Win 10 online games". */
  goal: string;
}

/** True if `stats` meets `item`'s milestone. */
export function meets(item: CosmeticItem, stats: RewardStats): boolean {
  return stats[item.stat] >= item.threshold;
}

/** Ids of every catalog item that `stats` has earned. */
export function earnedIds(stats: RewardStats): Set<string> {
  return new Set(CATALOG.filter((item) => meets(item, stats)).map((item) => item.id));
}

/** Ids earned by `after` that were not earned by `before`, in catalog order. */
export function newlyEarned(before: RewardStats, after: RewardStats): string[] {
  return CATALOG.filter((item) => meets(item, after) && !meets(item, before)).map((item) => item.id);
}

/**
 * Progress towards `item`. Ratings start at 1200, so a rating milestone
 * measures progress from there rather than from zero.
 */
export function progressOf(item: CosmeticItem, stats: RewardStats, start = 0): ItemProgress {
  const current = Math.min(stats[item.stat], item.threshold);
  const span = item.threshold - start;
  const fraction = span <= 0 ? 1 : Math.max(0, Math.min(1, (current - start) / span));
  return { current, target: item.threshold, fraction, goal: STAT_LABELS[item.stat].goal(item.threshold) };
}
