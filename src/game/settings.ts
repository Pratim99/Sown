/**
 * Game-mode settings shared by the controller and the side panel:
 * hot-seat, versus the computer or online, which side the human plays
 * against the computer, and AI strength.
 */
import type { Player } from '../core';
import type { AiLevel } from '../ai/client';

/** How the two seats are filled: both at this screen, versus the computer, or against a player online. */
export type GameMode = 'hotseat' | 'ai' | 'online';

/** User-selectable options for the current session. */
export interface Settings {
  mode: GameMode;
  /** The side the human plays in 'ai' mode. */
  humanSide: Player;
  level: AiLevel;
}

/** Settings used on first load. */
export const DEFAULT_SETTINGS: Settings = { mode: 'ai', humanSide: 0, level: 'medium' };

/** True if `player` is controlled by the computer under `settings`. */
export function isComputer(settings: Settings, player: Player): boolean {
  return settings.mode === 'ai' && player !== settings.humanSide;
}

/**
 * Reads settings saved as JSON (`raw`), falling back to the defaults for a
 * missing, unreadable or out-of-range value. Online mode is kept only when
 * this build has online play (`onlineAvailable`).
 */
export function parseSettings(raw: string | null, onlineAvailable: boolean): Settings {
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const s = JSON.parse(raw) as Partial<Settings>;
    return {
      mode: s.mode === 'hotseat' || (s.mode === 'online' && onlineAvailable) ? s.mode : 'ai',
      humanSide: s.humanSide === 1 ? 1 : 0,
      level: s.level === 'easy' || s.level === 'hard' ? s.level : 'medium',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}
