/**
 * How a local game against the computer counts towards rewards. A game
 * counts once, at the easiest level chosen at any point during it, and only
 * if it was played against the computer from start to finish with the same
 * side, so switching to hot seat, or to Easy, cannot earn a Hard win.
 */
import type { Player } from '../core';
import type { AiLevel } from '../ai/client';
import type { Settings } from './settings';

/** The reward bookkeeping of the game on the board. */
export interface BotTally {
  /** The easiest level chosen so far. */
  level: AiLevel;
  /** False once the game stopped being a straight game against the computer. */
  fair: boolean;
  /** True once the result has been reported. */
  reported: boolean;
}

/** Computer levels from easiest to hardest. */
const LEVEL_ORDER: readonly AiLevel[] = ['easy', 'medium', 'hard'];

/** The easier of two computer levels. */
export function easier(a: AiLevel, b: AiLevel): AiLevel {
  return LEVEL_ORDER.indexOf(a) <= LEVEL_ORDER.indexOf(b) ? a : b;
}

/** A new game's tally: fair if it starts against the computer. */
export function freshTally(settings: Settings): BotTally {
  return { level: settings.level, fair: settings.mode === 'ai', reported: false };
}

/** The tally after the settings change from `prev` to `next` mid-game. */
export function tallyAfterSettings(tally: BotTally, prev: Settings, next: Settings): BotTally {
  const seatsChanged = next.mode !== prev.mode || next.humanSide !== prev.humanSide;
  return {
    ...tally,
    fair: tally.fair && !seatsChanged && next.mode === 'ai',
    level: easier(tally.level, next.level),
  };
}

/**
 * The result to report for a finished game, or null if it does not count
 * (not fair, already reported, or not a game against the computer).
 */
export function botGameResult(tally: BotTally, settings: Settings, winner: Player | null): { level: AiLevel; won: boolean } | null {
  if (settings.mode !== 'ai' || !tally.fair || tally.reported) return null;
  return { level: tally.level, won: winner === settings.humanSide };
}
