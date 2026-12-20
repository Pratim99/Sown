/**
 * Writes src/shared/database.types.ts, the TypeScript types of the database
 * schema, from the migrations as applied to a running database:
 *
 *   npm run db:types            regenerate from the local Supabase stack
 *   npm run db:types -- --check fail (and show the difference) if the
 *                               committed file is out of date; CI runs this
 *
 * Set SUPABASE_DB_URL to read another database instead of the local stack
 * (any Postgres with the migrations applied gives the same file).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const TARGET = join(root, 'src/shared/database.types.ts');
const HEADER = `/**
 * The database schema as TypeScript types, generated from supabase/migrations by
 * \`npm run db:types\` (needs the local Supabase stack). Do not edit by hand: CI
 * regenerates it and fails if this copy is out of date. The corrections the
 * generator cannot make are in database.ts.
 */
`;

/** Runs a command from node_modules/.bin and returns what it printed. */
function run(command, args) {
  return execFileSync(join(root, 'node_modules/.bin', command), args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

/** Generates the types and returns the finished file's text (header added, formatted). */
function generate() {
  const source = process.env.SUPABASE_DB_URL ? ['--remote', process.env.SUPABASE_DB_URL] : ['--local'];
  const raw = run('supabase', ['gen', 'types', 'typescript', ...source, '--schema', 'public']);
  // Format in a scratch folder so the result does not depend on any formatter config in the repo.
  const scratch = join(mkdtempSync(join(tmpdir(), 'db-types-')), 'database.types.ts');
  writeFileSync(scratch, HEADER + raw);
  run('oxfmt', [scratch]);
  return readFileSync(scratch, 'utf8');
}

/** Writes the file, or with --check compares it and exits 1 when it differs. */
function main() {
  const fresh = generate();
  if (!process.argv.includes('--check')) {
    writeFileSync(TARGET, fresh);
    console.log('Wrote src/shared/database.types.ts');
    return;
  }
  const committed = readFileSync(TARGET, 'utf8');
  if (committed === fresh) {
    console.log('src/shared/database.types.ts matches the migrations.');
    return;
  }
  const scratch = join(mkdtempSync(join(tmpdir(), 'db-types-')), 'fresh.ts');
  writeFileSync(scratch, fresh);
  try {
    execFileSync('diff', ['-u', TARGET, scratch], { stdio: 'inherit' });
  } catch {
    // diff exits 1 when the files differ; its output above is the point.
  }
  console.error('\nsrc/shared/database.types.ts is out of date with supabase/migrations. Run `npm run db:types` and commit the result.');
  process.exit(1);
}

main();
