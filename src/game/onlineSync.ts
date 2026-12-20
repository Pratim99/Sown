/**
 * Deciding how to bring the board in line with an online game's move list
 * from the server. Pure, so every case is unit tested; GameController carries
 * out the plan (animating, reloading or just redrawing).
 */
import type { Move } from '../core';
import { sameMove } from '../shared/protocol';

/**
 * What to do with a move list from the server, given the moves on the board:
 * - `reload`: the lists disagree (or `force` and the lengths differ), so
 *   replay the server's list from the start without animation;
 * - `animate`: the server's list extends the board, so animate `extra`;
 * - `redraw`: nothing to apply. A list that is only behind the board is an
 *   older snapshot while the local move is still on its way.
 */
export type SyncPlan = { kind: 'reload' } | { kind: 'animate'; extra: Move[] } | { kind: 'redraw' };

/** Plans a sync of the board's `local` moves to the server's `server` moves. */
export function planSync(local: readonly Move[], server: readonly Move[], force: boolean): SyncPlan {
  const shared = Math.min(local.length, server.length);
  for (let i = 0; i < shared; i++) {
    if (!sameMove(local[i], server[i])) return { kind: 'reload' };
  }
  if (force && server.length !== local.length) return { kind: 'reload' };
  if (server.length > local.length) return { kind: 'animate', extra: server.slice(local.length) };
  return { kind: 'redraw' };
}
