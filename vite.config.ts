import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { readFileSync, writeFileSync } from 'node:fs';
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
 * Vite build config.
 * - Relative base so the built site works from any folder (Cloudflare Pages, a GitHub Pages sub-path,
 *   or any static server).
 * - Tailwind CSS v4 runs as a Vite plugin and emits only the classes the source uses.
 * - The AI runs in an ES-module Web Worker.
 * - Three.js is only reached through a dynamic import (BoardSwitcher), so it is split into its
 *   own lazily loaded chunk and never delays the first paint.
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
  };
});

/** The VITE_* variables from the process environment, as plain strings. */
function pickVite(source: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) if (key.startsWith('VITE_') && value) out[key] = value;
  return out;
}
