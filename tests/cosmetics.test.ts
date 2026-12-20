/**
 * Cosmetic rewards without a server: the catalog is well formed and matches
 * the database's copy of the unlock rules, progress and new-unlock checks
 * are right, and guest counters survive storage quirks.
 */
import { describe, expect, it } from 'vitest';
import { CATALOG, STAT_LABELS, emptyStats, itemById, itemsOfKind } from '../src/cosmetics/catalog';
import { addGuestGame, clearGuestProgress, guestStats, readGuestProgress } from '../src/cosmetics/guestProgress';
import { earnedIds, newlyEarned, progressOf } from '../src/cosmetics/progress';
import type { KeyValueStore } from '../src/platform/storage';

/** Every migration's SQL, by file name (Vite reads them at test time). */
const MIGRATIONS = import.meta.glob<string>('../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true });

/** Every cosmetic_items row inserted by the migrations, as [id, kind, stat, threshold]. */
function sqlItems(): [string, string, string, number][] {
  const rows: [string, string, string, number][] = [];
  for (const sql of Object.values(MIGRATIONS)) {
    for (const block of sql.matchAll(/insert into public\.cosmetic_items[^;]*;/g)) {
      for (const m of block[0].matchAll(/\('([a-z_]+)',\s*'([a-z]+)',\s*'([a-z_]+)',\s*(\d+)\)/g)) {
        rows.push([m[1], m[2], m[3], Number(m[4])]);
      }
    }
  }
  return rows;
}

/** An in-memory stand-in for localStorage. */
function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
}

describe('the cosmetics catalog', () => {
  it('has unique ids, an icon on every flair and none on titles', () => {
    expect(new Set(CATALOG.map((i) => i.id)).size).toBe(CATALOG.length);
    for (const item of CATALOG) {
      expect(item.threshold).toBeGreaterThan(0);
      expect(STAT_LABELS[item.stat]).toBeDefined();
      if (item.kind === 'flair') expect(item.icon).toMatch(/^[Mm]/);
      else expect(item.icon).toBeUndefined();
    }
    expect(itemsOfKind('flair').length + itemsOfKind('title').length).toBe(CATALOG.length);
    expect(itemById('flair_seedling')?.name).toBe('Seedling');
    expect(itemById('no_such_item')).toBeNull();
    expect(itemById(null)).toBeNull();
  });

  it('matches the cosmetic_items rows in the database migrations', () => {
    const fromSql = sqlItems().sort(([a], [b]) => a.localeCompare(b));
    const fromCatalog = CATALOG.map((i) => [i.id, i.kind, i.stat, i.threshold]).sort(([a], [b]) => String(a).localeCompare(String(b)));
    expect(fromSql).toEqual(fromCatalog);
  });
});

describe('reward progress', () => {
  it('earns items at their milestones and reports only the new ones', () => {
    const start = emptyStats();
    expect(earnedIds(start).size).toBe(0);
    const after = { ...start, games_total: 1, bot_wins_easy: 1 };
    expect(newlyEarned(start, after)).toEqual(['flair_seedling', 'flair_apprentice']);
    expect(newlyEarned(after, { ...after, games_total: 2 })).toEqual([]);
    expect(earnedIds({ ...start, peak_rating: 1650 })).toEqual(new Set(['title_rising_star', 'title_master_sower']));
  });

  it('measures progress, rating milestones from the starting rating', () => {
    const stats = { ...emptyStats(), online_wins: 4, peak_rating: 1300 };
    expect(progressOf(itemById('title_harvester')!, stats)).toEqual({ current: 4, target: 10, fraction: 0.4, goal: 'Win 10 online games' });
    expect(progressOf(itemById('title_rising_star')!, stats, 1200).fraction).toBeCloseTo(0.5);
    expect(progressOf(itemById('flair_seedling')!, { ...stats, games_total: 9 }).current).toBe(1);
  });
});

describe('guest progress', () => {
  it('counts computer games in storage and turns them into stats', () => {
    const store = memoryStore();
    expect(readGuestProgress(store)).toEqual({ games: 0, easy: 0, medium: 0, hard: 0 });
    addGuestGame('hard', true, store);
    addGuestGame('easy', false, store);
    const progress = readGuestProgress(store);
    expect(progress).toEqual({ games: 2, easy: 0, medium: 0, hard: 1 });
    expect(guestStats(progress)).toMatchObject({ games_total: 2, bot_wins_hard: 1, online_wins: 0 });
    clearGuestProgress(store);
    expect(readGuestProgress(store).games).toBe(0);
  });

  it('treats damaged or tampered data as zero', () => {
    const store = memoryStore();
    store.setItem('sown.guest-progress', '{not json');
    expect(readGuestProgress(store).games).toBe(0);
    store.setItem('sown.guest-progress', JSON.stringify({ games: -5, easy: 'lots', medium: 2.7, hard: Infinity }));
    expect(readGuestProgress(store)).toEqual({ games: 0, easy: 0, medium: 2, hard: 0 });
  });
});
