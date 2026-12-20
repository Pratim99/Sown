/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { headersFile } from './deploy/headers.ts';
import { cacheName, stampServiceWorker } from './deploy/serviceWorker.ts';

/**
 * Writes `dist/_headers` (security and caching headers for Cloudflare Pages)
 * from deploy/headers.ts, using this build's Supabase URL and Turnstile setting.
 */
function securityHeaders(env: Record<string, string>): Plugin {
  return {
    name: 'five-wells-security-headers',
    apply: 'build',
    /** Adds the generated file to the build output. */
    generateBundle() {
      const online = Boolean(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY);
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: headersFile({
          supabaseUrl: online ? env.VITE_SUPABASE_URL : null,
          turnstile: online && Boolean(env.VITE_TURNSTILE_SITE_KEY),
        }),
      });
    },
  };
}

/**
 * Writes the built `sw.js` from src/platform/sw.js with a cache name tied to this
 * build's file names (see deploy/serviceWorker.ts). The worker lives outside
 * public/ because Vite copies public files after the bundle, over any change.
 */
function serviceWorkerCache(): Plugin {
  return {
    name: 'sown-service-worker-cache',
    apply: 'build',
    /** Emits sw.js once every other output file is known. */
    generateBundle(_options, bundle) {
      const source = readFileSync(join(import.meta.dirname, 'src/platform/sw.js'), 'utf8');
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: stampServiceWorker(source, cacheName(Object.keys(bundle))) });
    },
  };
}

/**
 * The least test coverage (percent) each logic folder may have, measured by
 * the unit tests alone (`npm run test:coverage`; the database-backed tests in
 * tests/online run separately in CI and are not counted). Each floor sits a
 * point or two under the level measured on 2026-12-20, so coverage can only
 * hold or rise; raise a floor when a folder gains tests. The UI, the 3D board
 * and the Supabase adapters are left out: they are tested end to end instead.
 * src/online and server/game are low because their Supabase code only runs
 * against a real database.
 */
const COVERAGE_FLOORS = {
  'src/core/**': { lines: 97, branches: 94, functions: 95 },
  'src/ai/**': { lines: 93, branches: 88, functions: 91 },
  'src/cosmetics/**': { lines: 84, branches: 65, functions: 79 },
  'src/shared/**': { lines: 99, branches: 92, functions: 99 },
  'src/online/**': { lines: 33, branches: 28, functions: 38 },
  'src/game/**': { lines: 98, branches: 95, functions: 98 },
  'src/ui/board/overlay.ts': { lines: 98, branches: 95, functions: 98 },
  'server/game/**': { lines: 70, branches: 78, functions: 52 },
  'deploy/**': { lines: 98, branches: 98, functions: 98 },
};

/**
 * Vite build config.
 * - Relative base so the built site works from any folder (Cloudflare Pages, a GitHub Pages sub-path,
 *   or any static server).
 * - Tailwind CSS v4 runs as a Vite plugin and emits only the classes the source uses.
 * - The AI runs in an ES-module Web Worker.
 * - Three.js is only reached through a dynamic import (BoardSwitcher), so it is split into its
 *   own lazily loaded chunk and never delays the first paint.
 * - Tests: `npm run test:coverage` fails if coverage of the logic folders drops below
 *   COVERAGE_FLOORS (CI runs it on every pull request).
 * - Every build also writes `_headers` with the site's security headers (see deploy/headers.ts),
 *   and gives the service worker a cache name tied to the build (see deploy/serviceWorker.ts).
 */
export default defineConfig(({ mode }) => {
  // Same values the app sees through import.meta.env: .env files plus the process environment.
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...pickVite(process.env) };
  return {
    base: './',
    plugins: [tailwindcss(), securityHeaders(env), serviceWorkerCache()],
    worker: { format: 'es' },
    // The lazily loaded 3D chunk is ~630 KB raw / 160 KB gzipped; raise the warning limit to match.
    build: { target: 'es2022', chunkSizeWarningLimit: 700 },
    test: {
      coverage: {
        provider: 'v8',
        include: Object.keys(COVERAGE_FLOORS),
        reporter: ['text-summary', 'json-summary'],
        thresholds: COVERAGE_FLOORS,
      },
    },
  };
});

/** The VITE_* variables from the process environment, as plain strings. */
function pickVite(source: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) if (key.startsWith('VITE_') && value) out[key] = value;
  return out;
}
