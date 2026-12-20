/**
 * Arena: measures playing strength with real, complete games.
 *
 *   node training/dist/arena.mjs curve <runDir> [gamesPerCheckpoint]
 *     Learning curve. For every checkpoint ckpt-*.json in <runDir>, the
 *     learned evaluation at that checkpoint plays the shipped hand-tuned
 *     evaluation, both looking one turn ahead (the way the bots trained).
 *     Writes <runDir>/curve.json and prints a table.
 *
 *   node training/dist/arena.mjs match <games> <timeMs> [levelA] [levelB] [learnedA] [learnedB]
 *     Head-to-head with the real in-browser search (planTurn): by default
 *     Hard with the learned evaluation (A) vs today's Hard (B), each side
 *     given <timeMs> per turn.
 *
 * Fairness: games come in pairs that share the same random opening (two
 * random turns) with colours swapped, so neither side profits from a lucky
 * opening or from moving first. All games are seeded and reproducible.
 * Games run in parallel, one worker thread per CPU core.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FastBoard, NO_RESULT } from '../src/ai/fastboard';
import { makeRng } from '../src/ai/rng';
import { planTurn } from '../src/ai/search';
import type { AiLevel } from '../src/ai/client';
import { applyMove, newGame, type GameState } from '../src/core';
import { classicScorer, greedyTurn, learnedScorer, randomOpening } from './selfplay';

/** One game to play: which side A is, and the opening seed shared by its pair. */
interface GameTask {
  index: number;
  aIsDark: boolean;
  openingSeed: number;
}

/** What a worker needs to play games. */
type Job =
  | { kind: 'curve'; weights: number[] }
  | { kind: 'match'; timeMs: number; levelA: AiLevel; levelB: AiLevel; learnedA: boolean; learnedB: boolean };

/** Result of one game from A's point of view: 1 win, 0 loss, 0.5 draw. */
interface GameResult {
  index: number;
  score: number;
  turns: number;
  reason: string;
  /** Match games only: summed completed search depth and think time per side, and turn counts. */
  depthA?: number;
  depthB?: number;
  msA?: number;
  msB?: number;
  movesA?: number;
  movesB?: number;
}

/** Builds the paired game list: game 2k and 2k+1 share an opening, colours swapped. */
function pairedTasks(games: number, baseSeed: number): GameTask[] {
  return Array.from({ length: games }, (_, i) => ({
    index: i, aIsDark: i % 2 === 0, openingSeed: baseSeed + Math.floor(i / 2) * 7919,
  }));
}

/** Plays one one-turn-look-ahead game: learned weights (A) vs the hand-tuned evaluation (B). */
function playCurveGame(weights: number[], t: GameTask): GameResult {
  const rng = makeRng(t.openingSeed);
  const f = FastBoard.fromState(newGame());
  randomOpening(f, 2, rng);
  const a = learnedScorer(weights);
  const play = makeRng(t.openingSeed ^ 0x5bd1e995);
  while (f.winner === NO_RESULT) {
    const aToMove = (f.toMove === 0) === t.aIsDark;
    f.applyTurn(greedyTurn(f, aToMove ? a : classicScorer, play));
  }
  const aSide = t.aIsDark ? 0 : 1;
  const score = f.winner < 0 ? 0.5 : f.winner === aSide ? 1 : 0;
  return { index: t.index, score, turns: f.turnsPlayed, reason: f.winner < 0 ? 'draw' : 'decided' };
}

/** Plays one full-search game with planTurn for both sides (A and B settings from the job). */
function playMatchGame(job: Extract<Job, { kind: 'match' }>, t: GameTask): GameResult {
  const rng = makeRng(t.openingSeed);
  let s: GameState = newGame();
  // Two random full turns (placement + sow each) as the shared opening.
  const f = FastBoard.fromState(s);
  const opening: number[] = [];
  const moves = new Int32Array(36 * 800);
  for (let i = 0; i < 2; i++) {
    const n = f.genTurns(moves);
    const code = moves[Math.floor(rng() * n)];
    opening.push(code);
    f.applyTurn(code);
  }
  for (const code of opening) s = applyCode(s, code);
  const seeds = makeRng(t.openingSeed ^ 0x2545f491);
  const st = { depthA: 0, depthB: 0, msA: 0, msB: 0, movesA: 0, movesB: 0 };
  while (!s.result) {
    const aToMove = (s.toMove === 0) === t.aIsDark;
    const plan = planTurn(s, aToMove ? job.levelA : job.levelB, {
      seed: Math.floor(seeds() * 1e9),
      timeMs: job.timeMs,
      learned: aToMove ? job.learnedA : job.learnedB,
    });
    if (aToMove) {
      st.depthA += plan.depth;
      st.msA += plan.ms;
      st.movesA++;
    } else {
      st.depthB += plan.depth;
      st.msB += plan.ms;
      st.movesB++;
    }
    if (plan.place) s = applyMove(s, plan.place);
    s = applyMove(s, plan.sow);
  }
  const aSide = t.aIsDark ? 0 : 1;
  const r = s.result;
  const score = r.winner === null ? 0.5 : r.winner === aSide ? 1 : 0;
  return { index: t.index, score, turns: s.turnsPlayed, reason: r.reason, ...st };
}

/** Applies a FastBoard turn code to a core state with the core rules engine. */
function applyCode(s: GameState, code: number): GameState {
  const place = (code >> 10) - 1;
  const sow = code & 1023;
  let t = s;
  if (place >= 0) t = applyMove(t, { kind: 'place', cell: place });
  const from = sow >> 3;
  const DIRS = [[-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1]] as const;
  return applyMove(t, { kind: 'sow', from, dir: DIRS[sow & 7] });
}

/** Worker thread: plays the tasks it is sent and posts each result back. */
function workerMain(): void {
  const job = workerData as Job;
  parentPort!.on('message', (t: GameTask | null) => {
    if (t === null) {
      process.exit(0);
    }
    const r = job.kind === 'curve' ? playCurveGame(job.weights, t) : playMatchGame(job, t);
    parentPort!.postMessage(r);
  });
}

/** Runs `tasks` across a pool of worker threads and returns the results in index order. */
async function runPool(job: Job, tasks: GameTask[], onResult?: (r: GameResult, done: number) => void): Promise<GameResult[]> {
  const threads = Math.min(availableParallelism(), tasks.length);
  const results: GameResult[] = Array.from({ length: tasks.length });
  let next = 0;
  let done = 0;
  const self = fileURLToPath(import.meta.url);
  await Promise.all(Array.from({ length: threads }, () => new Promise<void>((resolve, reject) => {
    const w = new Worker(self, { workerData: job });
    /** Sends the next task, or tells the worker to stop. */
    const feed = (): void => {
      if (next < tasks.length) w.postMessage(tasks[next++]);
      else w.postMessage(null);
    };
    w.on('message', (r: GameResult) => {
      results[r.index] = r;
      done++;
      onResult?.(r, done);
      feed();
    });
    w.on('error', reject);
    w.on('exit', () => resolve());
    feed();
  })));
  return results;
}

/** Summarises results from A's point of view: wins, losses, draws and score percentage. */
function summarise(rs: GameResult[]): { wins: number; losses: number; draws: number; pct: number; avgTurns: number } {
  const wins = rs.filter((r) => r.score === 1).length;
  const losses = rs.filter((r) => r.score === 0).length;
  const draws = rs.length - wins - losses;
  const pct = (100 * (wins + draws / 2)) / rs.length;
  const avgTurns = rs.reduce((a, r) => a + r.turns, 0) / rs.length;
  return { wins, losses, draws, pct, avgTurns };
}

/** 95% confidence half-width (percentage points) of a score percentage over n games. */
function margin95(pct: number, n: number): number {
  const p = pct / 100;
  return 100 * 1.96 * Math.sqrt(Math.max(p * (1 - p), 1e-9) / n);
}

/** `curve` command: evaluates every checkpoint of a run against the hand-tuned evaluation. */
async function curve(runDir: string, games: number): Promise<void> {
  const files = readdirSync(runDir).filter((f) => /^ckpt-\d+\.json$/.test(f)).sort();
  const rows: { games: number; pct: number; wins: number; losses: number; draws: number; ci: number }[] = [];
  console.log('checkpoint   score vs hand-tuned (one-turn look-ahead)');
  for (const file of files) {
    const { games: trained, weights } = JSON.parse(readFileSync(`${runDir}/${file}`, 'utf8'));
    const rs = await runPool({ kind: 'curve', weights }, pairedTasks(games, 424242));
    const s = summarise(rs);
    const ci = margin95(s.pct, games);
    rows.push({ games: trained, pct: s.pct, wins: s.wins, losses: s.losses, draws: s.draws, ci });
    console.log(`${String(trained).padStart(7)}   ${s.pct.toFixed(1).padStart(5)}% ±${ci.toFixed(1)}  (W ${s.wins} L ${s.losses} D ${s.draws}, ${s.avgTurns.toFixed(1)} turns)`);
    writeFileSync(`${runDir}/curve.json`, JSON.stringify({ gamesPerCheckpoint: games, rows }, null, 1));
  }
}

/** `match` command: full-search head-to-head between two configurations. */
async function match(games: number, timeMs: number, levelA: AiLevel, levelB: AiLevel, learnedA: boolean, learnedB: boolean): Promise<void> {
  const label = (l: AiLevel, learned: boolean): string => `${l}(${learned ? 'learned' : 'hand-tuned'})`;
  console.log(`${label(levelA, learnedA)} vs ${label(levelB, learnedB)}: ${games} games, ${timeMs} ms per turn`);
  const start = Date.now();
  const rs = await runPool({ kind: 'match', timeMs, levelA, levelB, learnedA, learnedB }, pairedTasks(games, 909090), (_r, done) => {
    if (done % 10 === 0) console.log(`  ${done}/${games} done (${((Date.now() - start) / 60000).toFixed(1)} min)`);
  });
  const s = summarise(rs);
  const reasons: Record<string, number> = {};
  for (const r of rs) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  const sum = (k: keyof GameResult): number => rs.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const aDark = rs.filter((r) => r.index % 2 === 0);
  console.log(`A as Dark ${summarise(aDark).pct.toFixed(1)}%, A as Light ${summarise(rs.filter((r) => r.index % 2 === 1)).pct.toFixed(1)}%`);
  console.log(`avg completed depth: A ${(sum('depthA') / sum('movesA')).toFixed(2)}, B ${(sum('depthB') / sum('movesB')).toFixed(2)};`
    + ` avg ms per turn: A ${(sum('msA') / sum('movesA')).toFixed(0)}, B ${(sum('msB') / sum('movesB')).toFixed(0)}`);
  console.log(`A scored ${s.pct.toFixed(1)}% ±${margin95(s.pct, games).toFixed(1)}: W ${s.wins} L ${s.losses} D ${s.draws}; endings ${JSON.stringify(reasons)}; avg ${s.avgTurns.toFixed(1)} turns`);
}

/** Parses the command line and runs the chosen command. */
async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'curve') await curve(args[0], Number(args[1] ?? 400));
  else if (cmd === 'match') {
    await match(Number(args[0] ?? 100), Number(args[1] ?? 1500), (args[2] ?? 'hard') as AiLevel,
      (args[3] ?? 'hard') as AiLevel, (args[4] ?? 'true') === 'true', (args[5] ?? 'false') === 'true');
  } else {
    console.log('usage: arena curve <runDir> [games] | arena match <games> <timeMs> [levelA levelB learnedA learnedB]');
    process.exit(2);
  }
}

if (isMainThread) await main();
else workerMain();
