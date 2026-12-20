/**
 * Gives the website's service worker (src/platform/sw.js) a cache name that changes
 * with every build whose files change, written into `dist/sw.js` at build
 * time (see vite.config.ts).
 *
 * The worker keeps one cache and deletes every other one when it activates.
 * With a fixed name, hashed files from old builds stayed in that cache for
 * good; with a name tied to the build, each new deploy throws the previous
 * build's files away, and nobody has to remember to bump it by hand.
 */

/** The line in src/platform/sw.js that the build rewrites. */
export const CACHE_LINE = "const CACHE = 'sown-dev';";

/**
 * A cache name for a build made of `fileNames`: "sown-" and a short hash of
 * the sorted names. Built files carry a content hash in their names, so the
 * name changes exactly when some built file does.
 */
export function cacheName(fileNames: readonly string[]): string {
  // FNV-1a, 32-bit: short, stable, and needs no crypto module.
  let h = 0x811c9dc5;
  for (const ch of [...fileNames].sort().join('\n')) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `sown-${h.toString(16).padStart(8, '0')}`;
}

/**
 * Returns the worker's source with its cache name set to `name`. Throws if
 * the CACHE line is missing, so a renamed constant fails the build instead
 * of silently keeping one cache forever.
 */
export function stampServiceWorker(source: string, name: string): string {
  if (!source.includes(CACHE_LINE)) throw new Error(`src/platform/sw.js no longer contains ${CACHE_LINE}; update deploy/serviceWorker.ts.`);
  return source.replace(CACHE_LINE, `const CACHE = '${name}';`);
}
