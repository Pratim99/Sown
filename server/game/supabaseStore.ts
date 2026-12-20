/**
 * GameStore backed by the Supabase database (see supabase/migrations). Uses a
 * service-role client, which bypasses row-level security, so it must only
 * ever run on the server. Starting a game (and a ranked match) and ending a
 * game (with its match update and ratings) each happen inside one SQL
 * function, start_game and commit_game_change, in one transaction.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { asJson, fromRow, type AppDatabase } from '../../src/shared/database';
import type { Tables } from '../../src/shared/database.types';
import type { Move, Player } from '../../src/core';
import type { OnlineMatch } from '../../src/shared/match';
import type { OnlineGame, OnlineResult } from '../../src/shared/protocol';
import type { MatchUpdate } from './match';
import type { GameStore, NewGame, RematchOffer } from './service';

/** Postgres error code for a unique-constraint violation. */
const UNIQUE_VIOLATION = '23505';

/** Shape of a game id (a UUID). Anything else cannot name a game. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Throws a plain Error for an unexpected database failure (reported as server_error). */
function check(error: { message: string } | null): void {
  if (error) throw new Error(`database: ${error.message}`);
}

/**
 * Reads a game row as an OnlineGame. Later games of a ranked match have no
 * invite code (NULL in the database); the protocol spells that ''.
 */
function asGame(row: Tables<'games'> | null): OnlineGame | null {
  // A composite-returning SQL function yields an object whose fields are all null when it returned NULL.
  if (!row?.id) return null;
  return { ...fromRow<OnlineGame>(row), code: row.code ?? '' };
}

/** Creates a GameStore that reads and writes through `db` (a service-role client). */
export function supabaseStore(db: SupabaseClient<AppDatabase>): GameStore {
  /** Loads at most one game matching `column = value`. */
  const getBy = async (column: 'id' | 'code', value: string): Promise<OnlineGame | null> => {
    // Postgres rejects a malformed uuid with an error; that is simply "no such game".
    if (column === 'id' && !UUID.test(value)) return null;
    const { data, error } = await db.from('games').select('*').eq(column, value).maybeSingle();
    check(error);
    return asGame(data);
  };

  return {
    /** Inserts a waiting game, reporting an invite-code collision as 'code_taken'. */
    async insertGame(game: NewGame) {
      const { data, error } = await db.from('games').insert(game).select('*').single();
      if (error?.code === UNIQUE_VIOLATION) return 'code_taken';
      check(error);
      return asGame(data)!;
    },

    /** Loads a game by id. */
    getGame: (id) => getBy('id', id),

    /** Loads a game by invite code. */
    getGameByCode: (code) => getBy('code', code),

    /** Fills the open seat and starts the game, its clock and (if ranked) its match, through the atomic SQL function. */
    async seatPlayer(id: string, seat: 'dark' | 'light', userId: string) {
      const { data, error } = await db.rpc('start_game', { p_game: id, p_seat: seat, p_user: userId });
      check(error);
      return asGame(data);
    },

    /** Appends a move / ends the game (and moves its match on) through the atomic SQL function. */
    async commit(id: string, expected: number, move: Move | null, toMove: Player, result: OnlineResult | null, match?: MatchUpdate | null) {
      const { data, error } = await db.rpc('commit_game_change', {
        p_game: id, p_expected: expected, p_move: asJson(move), p_to_move: toMove, p_result: asJson(result), p_match: asJson(match ?? null),
      });
      check(error);
      return asGame(data);
    },

    /** Loads a match by id. */
    async getMatch(id: string) {
      if (!UUID.test(id)) return null;
      const { data, error } = await db.from('matches').select('*').eq('id', id).maybeSingle();
      check(error);
      return data ? fromRow<OnlineMatch>(data) : null;
    },

    /** Records activity through touch_game_activity, which stamps it with the database's clock. */
    async touchActivity(gameId: string, userId: string) {
      const { error } = await db.rpc('touch_game_activity', { p_game: gameId, p_user: userId });
      check(error);
    },

    /** Reads when a player was last active in a game. */
    async getActivity(gameId: string, userId: string) {
      if (!UUID.test(gameId)) return null;
      const { data, error } = await db.from('game_activity').select('active_at').eq('game_id', gameId).eq('user_id', userId).maybeSingle();
      check(error);
      return data?.active_at ?? null;
    },

    /** Creates a rematch offer and links the finished game to it (or returns its existing rematch), through the atomic SQL function. */
    async offerRematch(oldId: string, offer: RematchOffer) {
      const { data, error } = await db.rpc('offer_rematch', { p_old: oldId, p_offer: asJson(offer) });
      check(error);
      const game = asGame(data);
      if (!game) throw new Error(`offer_rematch returned nothing for game ${oldId}`);
      return game;
    },

    /** Aborts a game that is still waiting. */
    async abort(id: string) {
      const { data, error } = await db.from('games')
        .update({ status: 'aborted', updated_at: new Date().toISOString() })
        .eq('id', id).eq('status', 'waiting')
        .select('*').maybeSingle();
      check(error);
      return asGame(data);
    },
  };
}
