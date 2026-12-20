/**
 * Public entry point of the AI, used by the UI.
 *
 * Contract the UI relies on:
 *   export type AiLevel = 'easy' | 'medium' | 'hard';
 *   export function requestAiMove(state: GameState, level: AiLevel): Promise<Move>;
 * It returns ONE half-move legal in `state` (a placement in the place phase,
 * a sow in the sow phase).
 *
 * The search plans a whole turn (placement + sow) at once and runs in a Web
 * Worker so the main thread never blocks; when Worker is unavailable (Node,
 * tests) or fails, it falls back to searching synchronously. The sow half of
 * a planned turn is cached: when the UI asks for the sow right after
 * applying the AI's own planned placement, the cached sow is returned
 * without searching again. Otherwise the sow phase is searched on its own.
 */
import { applyMove, isLegal, type GameState, type Move, type SowMove } from '../core';
import { clearSearchCache, planTurn, type SearchOptions, type TurnPlan } from './search';
import type { AiRequest, AiResponse } from './worker';

/** Difficulty of the computer opponent. */
export type AiLevel = 'easy' | 'medium' | 'hard';

/** The planned sow waiting for the state reached after the AI's own placement. */
let pendingSow: { key: string; level: AiLevel; sow: SowMove } | null = null;

/** Lazily created worker, or null once creation has failed. */
let worker: Worker | null | undefined;
let nextId = 1;
const waiting = new Map<number, { resolve: (p: TurnPlan) => void; reject: (e: Error) => void }>();

/** Fixed seed for deterministic play (tests); null means random seeds. */
let fixedSeed: number | null = null;

/**
 * Makes the AI deterministic (pass a seed) or random again (pass null).
 * Mainly for tests and reproducible bug reports.
 */
export function setAiSeed(seed: number | null): void {
  fixedSeed = seed;
}

/**
 * Forgets any cached planned sow (e.g. after undo or a new game) and empties
 * this thread's transposition tables. The worker keeps its own tables; they
 * never give wrong answers (keys identify positions exactly) and age out on
 * their own, so they need no reset message.
 */
export function resetAiCache(): void {
  pendingSow = null;
  clearSearchCache();
}

/** A compact string identifying everything about a state that affects the AI's choice. */
function stateKey(s: GameState): string {
  return JSON.stringify([s.beads, s.lastSower, s.supply, s.toMove, s.phase, s.turnsPlayed, s.turnLimit, s.extraRounds, s.wellsToWin]);
}

/** Returns the shared worker, creating it on first use; null if workers are unavailable. */
function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker === 'undefined') return (worker = null);
  try {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    /** Resolves the pending job that matches the worker's answer. */
    w.onmessage = (e: MessageEvent<AiResponse>): void => {
      const job = waiting.get(e.data.id);
      if (!job) return;
      waiting.delete(e.data.id);
      if (e.data.plan) job.resolve(e.data.plan);
      else job.reject(new Error(e.data.error ?? 'AI worker failed'));
    };
    /** A broken worker: fails every pending job and stops using workers. */
    w.onerror = (): void => {
      worker = null;
      for (const job of waiting.values()) job.reject(new Error('AI worker crashed'));
      waiting.clear();
    };
    return (worker = w);
  } catch {
    return (worker = null);
  }
}

/** Plans a turn in the worker if possible, otherwise synchronously on this thread. */
async function plan(state: GameState, level: AiLevel, opts: SearchOptions): Promise<TurnPlan> {
  const w = getWorker();
  if (w) {
    try {
      return await new Promise<TurnPlan>((resolve, reject) => {
        const id = nextId++;
        waiting.set(id, { resolve, reject });
        const req: AiRequest = { id, state, level, opts };
        w.postMessage(req);
      });
    } catch {
      // Fall through to the synchronous search.
    }
  }
  return planTurn(state, level, opts);
}

/**
 * Returns one legal half-move for the player to move in `state`: the
 * placement in the place phase, the sow in the sow phase. Never mutates
 * `state`. Rejects if the game is over.
 */
export async function requestAiMove(state: GameState, level: AiLevel): Promise<Move> {
  if (state.result || state.phase === 'over') throw new Error('requestAiMove: the game is over');
  if (state.phase === 'sow' && pendingSow && pendingSow.level === level
    && pendingSow.key === stateKey(state) && isLegal(state, pendingSow.sow)) {
    const sow = pendingSow.sow;
    pendingSow = null;
    return sow;
  }
  pendingSow = null;
  const opts: SearchOptions = fixedSeed === null ? {} : { seed: fixedSeed };
  const p = await plan(state, level, opts);
  if (state.phase === 'place' && p.place) {
    pendingSow = { key: stateKey(applyMove(state, p.place)), level, sow: p.sow };
    return p.place;
  }
  return p.sow;
}
