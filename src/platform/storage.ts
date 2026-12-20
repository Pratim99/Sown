/**
 * Small, failure-tolerant wrapper around localStorage for the game's saved
 * preferences. Keys are namespaced with the game's storage prefix, and a value
 * saved under the old "Sown" prefix is moved to the new key the first
 * time it is read. Storage that is disabled or full never throws: reads return
 * null and writes are dropped, so the choice simply lasts for the visit.
 */
import { LEGACY_STORAGE_PREFIX, STORAGE_PREFIX } from '../brand';

/** The subset of the Web Storage API this module needs (lets tests pass a stand-in). */
export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Returns the page's localStorage, or null where it does not exist or access throws. */
function defaultStore(): KeyValueStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The full localStorage key for `name`, e.g. "sown.board". */
export function storageKey(name: string): string {
  return `${STORAGE_PREFIX}.${name}`;
}

/** The key `name` was saved under before the rename, e.g. "five-wells.board". */
export function legacyStorageKey(name: string): string {
  return `${LEGACY_STORAGE_PREFIX}.${name}`;
}

/**
 * Reads the value saved for `name`. If only a pre-rename value exists, it is
 * copied to the new key, the old key is removed, and that value is returned.
 */
export function readSaved(name: string, store: KeyValueStore | null = defaultStore()): string | null {
  if (!store) return null;
  try {
    const current = store.getItem(storageKey(name));
    if (current !== null) return current;
    const legacy = store.getItem(legacyStorageKey(name));
    if (legacy === null) return null;
    store.setItem(storageKey(name), legacy);
    store.removeItem(legacyStorageKey(name));
    return legacy;
  } catch {
    return null;
  }
}

/** Saves `value` for `name`, or forgets it when `value` is null. Errors are ignored. */
export function writeSaved(name: string, value: string | null, store: KeyValueStore | null = defaultStore()): void {
  if (!store) return;
  try {
    if (value === null) {
      store.removeItem(storageKey(name));
      store.removeItem(legacyStorageKey(name));
    } else {
      store.setItem(storageKey(name), value);
    }
  } catch {
    /* storage may be disabled or full; the value then lasts for this visit only */
  }
}
