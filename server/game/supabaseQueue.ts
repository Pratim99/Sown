/**
 * QueueStore backed by the Supabase database (see
 * supabase/migrations/20261217030000_matchmaking.sql). Joining or checking in,
 * finding candidates and pairing each run as one SQL function, so the
 * database's clock and row locks decide every race. Uses a service-role
 * client, which bypasses row-level security, so it must only run on the server.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { fromRow, type AppDatabase } from '../../src/shared/database';
import type { Tables } from '../../src/shared/database.types';
import type { GameMode } from '../../src/shared/match';
import type { QueueEntry } from '../../src/shared/matchmaking';
import type { OnlineGame } from '../../src/shared/protocol';
import type { PairSpec, QueueStore } from './matchmaking';

/** Throws a plain Error for an unexpected database failure (reported as server_error). */
function check(error: { message: string } | null): void {
  if (error) throw new Error(`database: ${error.message}`);
}

/** Reads a games row returned by pair_from_queue: NULL comes back as an object of nulls. */
function asGame(row: Tables<'games'> | null): OnlineGame | null {
  if (!row?.id) return null;
  return { ...fromRow<OnlineGame>(row), code: row.code ?? '' };
}

/** Creates a QueueStore that reads and writes through `db` (a service-role client). */
export function supabaseQueue(db: SupabaseClient<AppDatabase>): QueueStore {
  return {
    /** Reads the player's queue row. */
    async getEntry(userId) {
      const { data, error } = await db.from('match_queue').select('*').eq('user_id', userId).maybeSingle();
      check(error);
      return data ? fromRow<QueueEntry>(data) : null;
    },

    /** Joins the queue or checks in, through enter_queue. */
    async enter(userId, mode, staleAfterMs) {
      const { data, error } = await db.rpc('enter_queue', { p_user: userId, p_mode: mode, p_stale_ms: staleAfterMs });
      check(error);
      if (!data) throw new Error('enter_queue returned no row');
      return fromRow<QueueEntry>(data);
    },

    /** Lists waiting opponents through queue_candidates. */
    async candidates(me, minRating, maxRating, staleAfterMs, limit) {
      const { data, error } = await db.rpc('queue_candidates', {
        p_user: me.user_id, p_mode: me.mode, p_min: minRating, p_max: maxRating, p_stale_ms: staleAfterMs, p_limit: limit,
      });
      check(error);
      return (data ?? []).map(fromRow<QueueEntry>);
    },

    /** Pairs two waiting players through pair_from_queue. */
    async pair(callerId: string, otherId: string, spec: PairSpec) {
      const { data, error } = await db.rpc('pair_from_queue', {
        p_caller: callerId, p_other: otherId, p_mode: spec.mode, p_caller_side: spec.callerSide,
        p_clock_ms: spec.clock_ms, p_increment_ms: spec.increment_ms,
      });
      check(error);
      return asGame(data);
    },

    /** Deletes the player's row if it holds `gameId` (or is still waiting, for null). */
    async remove(userId: string, gameId: string | null) {
      const base = db.from('match_queue').delete().eq('user_id', userId);
      const { data, error } = await (gameId === null ? base.is('game_id', null) : base.eq('game_id', gameId)).select('user_id');
      check(error);
      return (data ?? []).length > 0;
    },

    /** Reads the modes of the player's active games. */
    async activeGameModes(userId: string) {
      const { data, error } = await db.from('games').select('mode')
        .or(`dark.eq.${userId},light.eq.${userId}`).eq('status', 'active');
      check(error);
      return (data ?? []).map((g) => fromRow<{ mode: GameMode }>(g).mode);
    },
  };
}
