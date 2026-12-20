/**
 * Every cosmetic reward in Sown, and the milestone that unlocks it.
 *
 * Cosmetics change how the game looks, never how it plays: nothing in the
 * rules engine, the AI, the clocks or the rating reads this file. Unlocks
 * are fixed milestones on a player's stats (no randomness), so every item
 * says exactly what earns it.
 *
 * The database keeps its own copy of the unlock rules (the cosmetic_items
 * rows in supabase/migrations/20261218020000_cosmetics.sql) so the server
 * can grant items when a game ends. tests/cosmetics.test.ts fails if the two
 * lists drift apart: add an item here AND in a new migration.
 */
import { START_RATING } from '../online/rating';

/** The kinds of cosmetic. Boards, bead sets and charms arrive in later releases. */
export type CosmeticKind = 'flair' | 'title';

/**
 * The counters unlocks are measured on (columns of public.player_stats).
 * Bot games are played in the browser, so the bot counters can be faked;
 * only modest items use them. Online and ranked counters are kept by the
 * server and cannot be faked.
 */
export type StatKey =
  | 'games_total'
  | 'bot_wins_easy'
  | 'bot_wins_medium'
  | 'bot_wins_hard'
  | 'online_wins'
  | 'ranked_match_wins'
  | 'peak_rating';

/** A player's reward counters, as read from public.player_stats. */
export type RewardStats = Record<StatKey, number>;

/** One reward. */
export interface CosmeticItem {
  /** Stable id stored in the database; never rename one that has shipped. */
  id: string;
  kind: CosmeticKind;
  name: string;
  /** The counter the unlock is measured on. */
  stat: StatKey;
  /** The item unlocks once `stat` reaches this value. */
  threshold: number;
  /** Flairs only: the badge drawn beside the player's name, as 24 x 24 stroke path data. */
  icon?: string;
}

/** How each counter is described to players, e.g. "Win 10 online games". */
export const STAT_LABELS: Record<StatKey, { goal: (n: number) => string; unit: string }> = {
  games_total: { goal: (n) => (n === 1 ? 'Finish your first game' : `Finish ${n} games`), unit: 'games' },
  bot_wins_easy: { goal: (n) => (n === 1 ? 'Beat the Easy computer' : `Beat the Easy computer ${n} times`), unit: 'wins' },
  bot_wins_medium: { goal: (n) => (n === 1 ? 'Beat the Medium computer' : `Beat the Medium computer ${n} times`), unit: 'wins' },
  bot_wins_hard: { goal: (n) => (n === 1 ? 'Beat the Hard computer' : `Beat the Hard computer ${n} times`), unit: 'wins' },
  online_wins: { goal: (n) => (n === 1 ? 'Win an online game' : `Win ${n} online games`), unit: 'wins' },
  ranked_match_wins: { goal: (n) => `Win ${n} ranked matches`, unit: 'match wins' },
  peak_rating: { goal: (n) => `Reach a rating of ${n}`, unit: 'peak rating' },
};

/** Badge path data (24 x 24 grid, drawn as 2 px strokes in gold). */
const ICONS = {
  seedling: 'M12 21v-9M12 12c0-4 3-7 8-7 0 4-3 7-8 7zM12 15c0-3-2.5-5.5-7-5.5 0 3.5 2.5 5.5 7 5.5',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z',
  stars: 'm8 4 1.6 3.3 3.6.5-2.6 2.5.6 3.6L8 12.2l-3.2 1.7.6-3.6-2.6-2.5 3.6-.5zM17 11l1.4 2.8 3.1.5-2.2 2.1.5 3.1-2.8-1.4-2.8 1.4.5-3.1-2.2-2.1 3.1-.5z',
  sword: 'M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2',
  beads: 'M7 8.5a2.5 2.5 0 1 0 0-.01M17 8.5a2.5 2.5 0 1 0 0-.01M12 17a2.5 2.5 0 1 0 0-.01',
  wheat: 'M12 21V8M12 8c-2-1-3-3-3-5 2 0 3 1.5 3 3.5 0-2 1-3.5 3-3.5 0 2-1 4-3 5M12 13c-2.5 0-4.5-1.5-5-4 2.5 0 4.5 1.5 5 4 .5-2.5 2.5-4 5-4-.5 2.5-2.5 4-5 4M12 18c-2.5 0-4.5-1.5-5-4 2.5 0 4.5 1.5 5 4 .5-2.5 2.5-4 5-4-.5 2.5-2.5 4-5 4',
  shield: 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6zM9 12l2 2 4-4',
  gem: 'M6 3h12l4 6-10 12L2 9zM2 9h20M12 21 8 9l4-6 4 6z',
} as const;

/** Every cosmetic, grouped by kind and ordered by how hard it is to earn. */
export const CATALOG: readonly CosmeticItem[] = [
  // Flairs: a badge beside your name.
  { id: 'flair_seedling', kind: 'flair', name: 'Seedling', stat: 'games_total', threshold: 1, icon: ICONS.seedling },
  { id: 'flair_apprentice', kind: 'flair', name: 'Apprentice', stat: 'bot_wins_easy', threshold: 1, icon: ICONS.star },
  { id: 'flair_journeyman', kind: 'flair', name: 'Journeyman', stat: 'bot_wins_medium', threshold: 1, icon: ICONS.stars },
  { id: 'flair_first_harvest', kind: 'flair', name: 'First Harvest', stat: 'online_wins', threshold: 1, icon: ICONS.wheat },
  { id: 'flair_hard_slayer', kind: 'flair', name: 'Hard-bot Slayer', stat: 'bot_wins_hard', threshold: 1, icon: ICONS.sword },
  { id: 'flair_sower', kind: 'flair', name: 'Sower', stat: 'games_total', threshold: 50, icon: ICONS.beads },
  { id: 'flair_contender', kind: 'flair', name: 'Contender', stat: 'ranked_match_wins', threshold: 5, icon: ICONS.shield },
  { id: 'flair_gem', kind: 'flair', name: 'Gem of the Wells', stat: 'peak_rating', threshold: 1800, icon: ICONS.gem },
  // Titles: a line under your name.
  { id: 'title_patient_sower', kind: 'title', name: 'Patient Sower', stat: 'games_total', threshold: 200 },
  { id: 'title_machine_tamer', kind: 'title', name: 'Machine Tamer', stat: 'bot_wins_hard', threshold: 10 },
  { id: 'title_harvester', kind: 'title', name: 'Harvester', stat: 'online_wins', threshold: 10 },
  { id: 'title_well_keeper', kind: 'title', name: 'Well Keeper', stat: 'online_wins', threshold: 50 },
  { id: 'title_seasoned_rival', kind: 'title', name: 'Seasoned Rival', stat: 'ranked_match_wins', threshold: 25 },
  { id: 'title_centurion', kind: 'title', name: 'Centurion', stat: 'ranked_match_wins', threshold: 100 },
  { id: 'title_rising_star', kind: 'title', name: 'Rising Star', stat: 'peak_rating', threshold: 1400 },
  { id: 'title_master_sower', kind: 'title', name: 'Master Sower', stat: 'peak_rating', threshold: 1600 },
  { id: 'title_grandmaster', kind: 'title', name: 'Grandmaster of Wells', stat: 'peak_rating', threshold: 2000 },
  { id: 'title_thousand_seeds', kind: 'title', name: 'Thousand Seeds', stat: 'games_total', threshold: 1000 },
];

/** Items by id, for quick lookups. */
const BY_ID: ReadonlyMap<string, CosmeticItem> = new Map(CATALOG.map((item) => [item.id, item]));

/** The item with `id`, or null for an unknown (or retired) id. */
export function itemById(id: string | null | undefined): CosmeticItem | null {
  return id ? BY_ID.get(id) ?? null : null;
}

/** The catalog's items of one kind, in catalog order. */
export function itemsOfKind(kind: CosmeticKind): CosmeticItem[] {
  return CATALOG.filter((item) => item.kind === kind);
}

/** A player with nothing played yet (peak rating starts at the starting rating). */
export function emptyStats(): RewardStats {
  return {
    games_total: 0, bot_wins_easy: 0, bot_wins_medium: 0, bot_wins_hard: 0,
    online_wins: 0, ranked_match_wins: 0, peak_rating: START_RATING,
  };
}
