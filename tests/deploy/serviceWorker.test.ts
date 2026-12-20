/**
 * Tests for the service worker's build-time cache name (deploy/serviceWorker.ts):
 * the name follows the build's files, and the real worker source carries the
 * line the build rewrites.
 */
import { describe, expect, it } from 'vitest';
import worker from '../../src/platform/sw.js?raw';
import { CACHE_LINE, cacheName, stampServiceWorker } from '../../deploy/serviceWorker';

describe('cacheName', () => {
  it('is stable for the same files in any order', () => {
    expect(cacheName(['assets/a-1.js', 'index.html'])).toBe(cacheName(['index.html', 'assets/a-1.js']));
    expect(cacheName(['index.html'])).toMatch(/^sown-[0-9a-f]{8}$/);
  });

  it('changes when any built file changes', () => {
    expect(cacheName(['assets/a-1.js', 'index.html'])).not.toBe(cacheName(['assets/a-2.js', 'index.html']));
  });
});

describe('stampServiceWorker', () => {
  it('sets the cache name in the real worker, and only there', () => {
    expect(worker).toContain(CACHE_LINE);
    const stamped = stampServiceWorker(worker, 'sown-0123abcd');
    expect(stamped).toContain("const CACHE = 'sown-0123abcd';");
    expect(stamped).not.toContain(CACHE_LINE);
    expect(stamped.length).toBe(worker.length + 'sown-0123abcd'.length - 'sown-dev'.length);
  });

  it('fails the build if the CACHE line was renamed', () => {
    expect(() => stampServiceWorker("const CACHE_NAME = 'x';", 'sown-0123abcd')).toThrow(/no longer contains/);
  });
});
