/**
 * Tests for saved preferences (src/platform/storage.ts): keys are namespaced under
 * the game's name, values saved under the pre-rename "five-wells" keys are
 * carried over exactly once, and broken or missing storage never throws.
 */
import { describe, expect, it } from 'vitest';
import { GAME_NAME, LEGACY_STORAGE_PREFIX, STORAGE_PREFIX } from '../src/brand';
import { legacyStorageKey, readSaved, storageKey, writeSaved, type KeyValueStore } from '../src/platform/storage';

/** A Map-backed stand-in for localStorage that behaves like the real API. */
class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, string>();

  /** Returns the stored value, or null when the key is absent (as Storage does). */
  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null;
  }

  /** Stores the value as a string under `key`. */
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }

  /** Deletes `key` if present. */
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

/** A store whose every call throws, like localStorage in some private-browsing modes. */
const brokenStore: KeyValueStore = {
  getItem: () => { throw new Error('SecurityError'); },
  setItem: () => { throw new Error('QuotaExceededError'); },
  removeItem: () => { throw new Error('SecurityError'); },
};

describe('brand', () => {
  it('names the game Sown and stores under its own prefix', () => {
    expect(GAME_NAME).toBe('Sown');
    expect(STORAGE_PREFIX).toBe('sown');
    expect(LEGACY_STORAGE_PREFIX).toBe('five-wells');
  });
});

describe('storage keys', () => {
  it('namespaces new and legacy keys', () => {
    expect(storageKey('board')).toBe('sown.board');
    expect(storageKey('online.game')).toBe('sown.online.game');
    expect(legacyStorageKey('board')).toBe('five-wells.board');
  });
});

describe('readSaved / writeSaved', () => {
  it('round-trips a value under the new key', () => {
    const store = new MemoryStore();
    writeSaved('board', 'flat', store);
    expect(store.getItem('sown.board')).toBe('flat');
    expect(readSaved('board', store)).toBe('flat');
  });

  it('returns null when nothing was saved', () => {
    expect(readSaved('board', new MemoryStore())).toBeNull();
  });

  it('moves a pre-rename value to the new key on first read', () => {
    const store = new MemoryStore();
    store.setItem('five-wells.settings', '{"mode":"hotseat"}');
    expect(readSaved('settings', store)).toBe('{"mode":"hotseat"}');
    expect(store.getItem('sown.settings')).toBe('{"mode":"hotseat"}');
    expect(store.getItem('five-wells.settings')).toBeNull();
    // A second read comes from the new key alone.
    expect(readSaved('settings', store)).toBe('{"mode":"hotseat"}');
    expect([...store.data.keys()]).toEqual(['sown.settings']);
  });

  it('prefers the new key over a leftover legacy value', () => {
    const store = new MemoryStore();
    store.setItem('five-wells.board', 'flat');
    store.setItem('sown.board', '3d');
    expect(readSaved('board', store)).toBe('3d');
    expect(store.getItem('five-wells.board')).toBe('flat');
  });

  it('forgets a value under both keys when written as null', () => {
    const store = new MemoryStore();
    store.setItem('sown.online.game', 'g1');
    store.setItem('five-wells.online.game', 'g0');
    writeSaved('online.game', null, store);
    expect(store.data.size).toBe(0);
    // With both gone, the old id cannot come back through migration.
    expect(readSaved('online.game', store)).toBeNull();
  });

  it('never throws when storage is broken or missing', () => {
    expect(readSaved('board', brokenStore)).toBeNull();
    expect(() => writeSaved('board', 'flat', brokenStore)).not.toThrow();
    expect(() => writeSaved('board', null, brokenStore)).not.toThrow();
    expect(readSaved('board', null)).toBeNull();
    expect(() => writeSaved('board', 'flat', null)).not.toThrow();
  });
});
