/**
 * In-memory QueueStore for unit tests. Behaves like the SQL functions in
 * supabase/migrations/20261217030000_matchmaking.sql (keep your place only
 * while checking in, stale players left out, pairing only two players who
 * are both still waiting, ranked pairing creating a match whose player A
 * waited longer) and creates games in a MemoryStore, using its clock.
 */
import type { GameMode } from '../../src/shared/match';
import type { QueueEntry } from '../../src/shared/matchmaking';
import type { OnlineMatch } from '../../src/shared/match';
import type { OnlineGame } from '../../src/shared/protocol';
import type { PairSpec, QueueStore } from '../../server/game/matchmaking';
import type { MemoryStore } from './memoryStore';

/** A QueueStore over a Map, with the rows exposed for assertions. */
export class MemoryQueue implements QueueStore {
  readonly rows = new Map<string, QueueEntry>();

  /** Creates a queue that puts paired games into `games`; `ratings` gives each player's rating (1200 if unknown). */
  constructor(private readonly games: MemoryStore, readonly ratings = new Map<string, number>()) {}

  /** Reads a player's row (a copy). */
  async getEntry(userId: string): Promise<QueueEntry | null> {
    const row = this.rows.get(userId);
    return row ? { ...row } : null;
  }

  /** Joins or checks in, keeping the player's place only if they are still waiting for the same mode and fresh. */
  async enter(userId: string, mode: GameMode, staleAfterMs: number): Promise<QueueEntry> {
    const now = this.games.now();
    const row = this.rows.get(userId);
    if (row?.game_id) return { ...row };
    if (row && row.mode === mode && now - Date.parse(row.seen_at) <= staleAfterMs) {
      row.seen_at = this.games.stamp();
      return { ...row };
    }
    const stamp = this.games.stamp();
    const fresh: QueueEntry = { user_id: userId, mode, rating: this.ratings.get(userId) ?? 1200, joined_at: stamp, seen_at: stamp, game_id: null };
    this.rows.set(userId, fresh);
    return { ...fresh };
  }

  /** Lists fresh waiting players of the same mode within the rating bounds, longest waiting first. */
  async candidates(me: QueueEntry, minRating: number | null, maxRating: number | null, staleAfterMs: number, limit: number): Promise<QueueEntry[]> {
    const now = this.games.now();
    return [...this.rows.values()]
      .filter((r) => r.mode === me.mode && r.game_id === null && r.user_id !== me.user_id
        && now - Date.parse(r.seen_at) <= staleAfterMs
        && (minRating === null || r.rating >= minRating) && (maxRating === null || r.rating <= maxRating))
      .sort((x, y) => Date.parse(x.joined_at) - Date.parse(y.joined_at))
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }

  /** Pairs two waiting players into a new active game (and match, for ranked). */
  async pair(callerId: string, otherId: string, spec: PairSpec): Promise<OnlineGame | null> {
    const me = this.rows.get(callerId);
    const them = this.rows.get(otherId);
    if (callerId === otherId || !me || !them || me.game_id || them.game_id || me.mode !== spec.mode || them.mode !== spec.mode) return null;
    const dark = spec.callerSide === 0 ? callerId : otherId;
    const light = dark === callerId ? otherId : callerId;
    const a = Date.parse(them.joined_at) < Date.parse(me.joined_at) ? otherId : callerId;
    const game = this.games.addGame({
      code: '', status: 'active', mode: spec.mode, created_by: a, dark, light, clock_ms: [...spec.clock_ms], increment_ms: spec.increment_ms,
    });
    if (spec.mode === 'ranked') {
      const stamp = this.games.stamp();
      const match: OnlineMatch = {
        id: `m${this.games.nextId++}`, status: 'active', player_a: a, player_b: a === callerId ? otherId : callerId,
        a_first_side: dark === a ? 0 : 1, games_played: 0, points: [0, 0], current_game: game.id,
        result: null, rating_delta: null, created_at: stamp, updated_at: stamp,
      };
      this.games.matches.set(match.id, match);
      game.match_id = match.id;
      game.match_game = 1;
    }
    this.rows.delete(callerId);
    them.game_id = game.id;
    return structuredClone(game);
  }

  /** Removes the player's row if it holds `gameId` (null: if still waiting). */
  async remove(userId: string, gameId: string | null): Promise<boolean> {
    const row = this.rows.get(userId);
    if (!row || row.game_id !== gameId) return false;
    this.rows.delete(userId);
    return true;
  }

  /** Modes of the player's active games in the MemoryStore. */
  async activeGameModes(userId: string): Promise<GameMode[]> {
    return [...this.games.games.values()]
      .filter((g) => g.status === 'active' && (g.dark === userId || g.light === userId))
      .map((g) => g.mode);
  }
}
