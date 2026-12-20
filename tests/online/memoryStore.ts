/**
 * In-memory GameStore for unit tests: behaves like the database functions
 * (seat only if open, commit only if move_count still matches, the clock
 * charged and topped up by each sow, ranked matches started on join and moved
 * on when a game ends) but keeps no ratings. The time it stamps comes from
 * `now`, so tests can move the clock as the database's now() would.
 */
import type { Move, Player } from '../../src/core';
import type { OnlineMatch } from '../../src/online/match';
import type { OnlineGame, OnlineResult } from '../../src/online/protocol';
import type { MatchUpdate } from '../../server/game/match';
import type { Clock, GameStore, NewGame, RematchOffer } from '../../server/game/service';

/** A GameStore over Maps, with the rows exposed for assertions. */
export class MemoryStore implements GameStore {
  readonly games = new Map<string, OnlineGame>();
  readonly matches = new Map<string, OnlineMatch>();
  /** Last activity per "gameId/userId", as ISO times. */
  readonly activity = new Map<string, string>();
  /** Counter for new ids; MemoryQueue draws match ids from it too. */
  nextId = 1;

  /** Creates an empty store whose timestamps read `now` (the real time by default). */
  constructor(public now: Clock = Date.now) {}

  /** The current time as an ISO string. */
  stamp(): string {
    return new Date(this.now()).toISOString();
  }

  /** Inserts a waiting game unless its code is taken. */
  async insertGame(game: NewGame): Promise<OnlineGame | 'code_taken'> {
    if ([...this.games.values()].some((g) => g.code === game.code)) return 'code_taken';
    return structuredClone(this.addGame({ status: 'waiting', ...game }));
  }

  /** Stores a new game row built from `fields` and returns it (not a copy). Also used by MemoryQueue to create paired games. */
  addGame(fields: Omit<OnlineGame, 'id' | 'moves' | 'move_count' | 'to_move' | 'turn_started_at' | 'result'
    | 'rating_delta' | 'match_id' | 'match_game' | 'next_game' | 'rematch_of' | 'rematch_game' | 'invited' | 'created_at' | 'updated_at'>
    & Partial<OnlineGame>): OnlineGame {
    const now = this.stamp();
    const row: OnlineGame = {
      id: `g${this.nextId++}`, moves: [], move_count: 0, to_move: 0, turn_started_at: now,
      result: null, rating_delta: null, match_id: null, match_game: null, next_game: null,
      rematch_of: null, rematch_game: null, invited: null,
      created_at: now, updated_at: now, ...fields,
    };
    this.games.set(row.id, row);
    return row;
  }

  /** Loads by id. */
  async getGame(id: string): Promise<OnlineGame | null> {
    const g = this.games.get(id);
    return g ? structuredClone(g) : null;
  }

  /** Loads by code (later games of a match have none). */
  async getGameByCode(code: string): Promise<OnlineGame | null> {
    const g = [...this.games.values()].find((x) => x.code !== '' && x.code === code);
    return g ? structuredClone(g) : null;
  }

  /** Seats a player if the game is waiting and the seat is open; a ranked game also starts its match. */
  async seatPlayer(id: string, seat: 'dark' | 'light', userId: string): Promise<OnlineGame | null> {
    const g = this.games.get(id);
    if (!g || g.status !== 'waiting' || g[seat] !== null) return null;
    g[seat] = userId;
    g.status = 'active';
    g.turn_started_at = this.stamp();
    if (g.mode === 'ranked') {
      const now = this.stamp();
      const match: OnlineMatch = {
        id: `m${this.nextId++}`, status: 'active', player_a: g.created_by, player_b: userId,
        a_first_side: g.dark === g.created_by ? 0 : 1, games_played: 0, points: [0, 0], current_game: g.id,
        result: null, rating_delta: null, created_at: now, updated_at: now,
      };
      this.matches.set(match.id, match);
      g.match_id = match.id;
      g.match_game = 1;
    }
    return structuredClone(g);
  }

  /** Appends a move / ends the game if move_count still matches, moving a ranked match on like the SQL function. */
  async commit(
    id: string, expected: number, move: Move | null, toMove: Player, result: OnlineResult | null, match?: MatchUpdate | null,
  ): Promise<OnlineGame | null> {
    const g = this.games.get(id);
    if (!g || g.status !== 'active' || g.move_count !== expected) return null;
    if (result && g.mode === 'ranked' && (!match || !g.match_id)) throw new Error(`ranked game ${id} ended without a match update`);
    if (move) {
      // A first move during the break between games starts the mover's clock at once.
      if (Date.parse(g.turn_started_at) > this.now()) g.turn_started_at = this.stamp();
      g.moves.push(move);
      g.move_count++;
      if (move.kind === 'sow') {
        // A sow completes a turn: charge the mover, add the increment, start the next player's clock.
        const spent = this.now() - Date.parse(g.turn_started_at);
        g.clock_ms[g.to_move] = Math.max(0, g.clock_ms[g.to_move] - spent) + g.increment_ms;
        g.turn_started_at = this.stamp();
      }
    }
    g.to_move = toMove;
    if (result) {
      g.result = result;
      g.status = 'finished';
      if (match && g.match_id) this.moveMatchOn(g, match);
    }
    return structuredClone(g);
  }

  /** Applies a match update after ranked game `g` ended: score, next game, or final result. */
  private moveMatchOn(g: OnlineGame, update: MatchUpdate): void {
    const m = this.matches.get(g.match_id!)!;
    if (update.next) {
      const next = this.addGame({
        code: '', status: 'active', mode: 'ranked', created_by: g.created_by,
        dark: update.next.dark, light: update.next.light, clock_ms: update.next.clock_ms, increment_ms: update.next.increment_ms,
        match_id: m.id, match_game: (g.match_game ?? 0) + 1,
        turn_started_at: new Date(this.now() + update.next.start_delay_ms).toISOString(),
      });
      g.next_game = next.id;
      m.current_game = next.id;
    }
    m.points = update.points;
    m.games_played = update.games_played;
    if (update.result) {
      m.status = 'finished';
      m.result = update.result;
    }
  }

  /** Loads a match by id. */
  async getMatch(id: string): Promise<OnlineMatch | null> {
    const m = this.matches.get(id);
    return m ? structuredClone(m) : null;
  }

  /** Records activity at the store's current time. */
  async touchActivity(gameId: string, userId: string): Promise<void> {
    this.activity.set(`${gameId}/${userId}`, this.stamp());
  }

  /** Reads the last recorded activity. */
  async getActivity(gameId: string, userId: string): Promise<string | null> {
    return this.activity.get(`${gameId}/${userId}`) ?? null;
  }

  /** Creates a rematch offer and links the old game to it, or returns the old game's existing rematch. */
  async offerRematch(oldId: string, offer: RematchOffer): Promise<OnlineGame> {
    const old = this.games.get(oldId)!;
    if (old.rematch_game) return structuredClone(this.games.get(old.rematch_game)!);
    const game = this.addGame({ status: 'waiting', code: '', rematch_of: oldId, ...offer });
    old.rematch_game = game.id;
    return structuredClone(game);
  }

  /** Marks a waiting game as aborted. */
  async abort(id: string): Promise<OnlineGame | null> {
    const g = this.games.get(id);
    if (!g || g.status !== 'waiting') return null;
    g.status = 'aborted';
    return structuredClone(g);
  }
}
