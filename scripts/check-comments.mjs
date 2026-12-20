/**
 * Enforces the project rule that every function and method says what it does:
 * each one needs a comment (`/** ... *\/` or `//`) directly above it. Run with
 * `npm run lint:comments` (part of `npm run lint`); exits 1 and lists every
 * function without one.
 *
 * Counted: function declarations, class methods (constructors, getters and
 * setters too), object-literal methods, and top-level `const x = () => ...` or
 * `function` expressions. Not counted: inline callbacks such as
 * `items.map((x) => ...)`, which their surrounding code explains.
 *
 * It parses with oxc-parser rather than the TypeScript compiler because this
 * repository uses TypeScript 7, which has no JavaScript API.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseSync } from 'oxc-parser';

/** Folders and single files checked, relative to the repository root. */
const ROOTS = ['src', 'server', 'deploy', 'scripts', 'training', 'tests', 'vite.config.ts', 'capacitor.config.ts'];
/** Folders never entered: dependencies, build output and generated code. */
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);
/** File types checked. */
const EXTENSIONS = /\.(ts|mts|mjs|js)$/;

const root = join(import.meta.dirname, '..');

/** Lists every file to check under `path` (a file or a folder), recursively. */
function filesUnder(path) {
  if (statSync(path).isFile()) return EXTENSIONS.test(path) ? [path] : [];
  return readdirSync(path).flatMap((name) => (SKIP_DIRS.has(name) ? [] : filesUnder(join(path, name))));
}

/** True when `node` is an arrow function or a function expression. */
function isFunctionValue(node) {
  return node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';
}

/**
 * Walks the syntax tree and calls `found(node, name)` for every function the
 * rule counts. `node` is the outermost node its comment would sit above (an
 * export wraps a declaration, a `const` wraps its arrow function).
 */
function visitFunctions(program, found) {
  /** Visits `node` and its children; `parent` is the node that holds it. */
  const walk = (node, parent) => {
    if (!node || typeof node.type !== 'string') return;
    const owner = parent && /^Export(Named|Default)Declaration$/.test(parent.type) ? parent : node;
    if (node.type === 'FunctionDeclaration' && node.body) found(owner, node.id?.name ?? 'default function');
    if (node.type === 'MethodDefinition' || node.type === 'TSAbstractMethodDefinition') found(node, keyName(node.key));
    if (node.type === 'Property' && node.method) found(node, keyName(node.key));
    if (node.type === 'VariableDeclaration' && (parent?.type === 'Program' || owner !== node)) {
      for (const d of node.declarations) if (isFunctionValue(d.init)) found(owner, d.id.name ?? 'function');
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) for (const child of value) walk(child, node);
      else if (value && typeof value === 'object') walk(value, node);
    }
  };
  walk(program, null);
}

/** The readable name of a method's key (`foo`, `[Symbol.iterator]`, `"quoted"`). */
function keyName(key) {
  return key?.name ?? key?.value ?? '[computed]';
}

/** True when a comment ends just above `start`, with only whitespace between. */
function hasLeadingComment(source, comments, start) {
  return comments.some((c) => c.end <= start && source.slice(c.end, start).trim() === '');
}

/** Returns the 1-based line number of character offset `at`. */
function lineOf(source, at) {
  let line = 1;
  for (let i = 0; i < at; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}

/** Checks every file and reports functions without a comment. */
function main() {
  const missing = [];
  let total = 0;
  for (const file of ROOTS.flatMap((r) => filesUnder(join(root, r)))) {
    const source = readFileSync(file, 'utf8');
    const { program, comments, errors } = parseSync(file, source);
    if (errors.length) {
      missing.push(`${relative(root, file)}: could not be parsed (${errors[0].message})`);
      continue;
    }
    visitFunctions(program, (node, name) => {
      total++;
      if (!hasLeadingComment(source, comments, node.start)) {
        missing.push(`${relative(root, file)}:${lineOf(source, node.start)}  ${name}`);
      }
    });
  }
  if (missing.length) {
    console.error(`${missing.length} of ${total} functions have no comment saying what they do:\n  ${missing.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`All ${total} functions and methods have a comment.`);
}

main();
