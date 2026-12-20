/**
 * Checks the Supabase migration files themselves, before any database sees
 * them. `supabase db push` (run by the deploy on every push to main) refuses
 * two migrations with the same version, and parallel branches have picked the
 * same timestamp before (seasons and cosmetics both took 20261218020000), so a
 * clash must fail the tests on the pull request, not the deploy after merging.
 */
import { describe, expect, it } from 'vitest';

/** Paths of the migration files (Vite lists them at build time; contents are not loaded). */
const PATHS = Object.keys(import.meta.glob('../../supabase/migrations/*.sql'));

/** Every migration file name, sorted the way the Supabase CLI applies them. */
function migrationFiles(): string[] {
  return PATHS.map((p) => p.slice(p.lastIndexOf('/') + 1)).sort();
}

/** The version of a migration: the digits before the first underscore. */
function versionOf(file: string): string {
  return file.split('_')[0];
}

describe('Supabase migrations', () => {
  it('are all named <14-digit timestamp>_<snake_case name>.sql', () => {
    const bad = migrationFiles().filter((f) => !/^\d{14}_[a-z0-9_]+\.sql$/.test(f));
    expect(bad).toEqual([]);
  });

  it('never share a version (two branches picking the same timestamp breaks the deploy)', () => {
    const seen = new Map<string, string[]>();
    for (const f of migrationFiles()) seen.set(versionOf(f), [...(seen.get(versionOf(f)) ?? []), f]);
    const clashes = [...seen.values()].filter((files) => files.length > 1);
    expect(clashes).toEqual([]);
  });

});
