/**
 * The database helpers in src/shared/database.ts. Most of what they do is at
 * compile time (a row missing a field does not type-check), so these tests
 * pin down the runtime half: both helpers hand the value through unchanged.
 */
import { describe, expect, it } from 'vitest';
import { asJson, fromRow } from '../../src/shared/database';
import type { OnlineMatch } from '../../src/shared/match';

describe('fromRow', () => {
  it('returns the row itself, typed as the app type', () => {
    const row = {
      id: 'm1', status: 'active', player_a: 'a', player_b: 'b', a_first_side: 0, games_played: 1,
      points: [2, 0], current_game: 'g1', result: null, rating_delta: null, created_at: '', updated_at: '',
    };
    const match = fromRow<OnlineMatch>(row);
    expect(match).toBe(row);
    expect(match.points).toEqual([2, 0]);
  });

  it('refuses at compile time a row that lacks a field of the app type', () => {
    // @ts-expect-error `points` is missing, as after renaming the column.
    expect(fromRow<Pick<OnlineMatch, 'id' | 'points'>>({ id: 'm1' })).toEqual({ id: 'm1' });
  });
});

describe('asJson', () => {
  it('passes plain data through unchanged', () => {
    const move = { kind: 'sow', from: 12, dir: [-1, 0] };
    expect(asJson(move)).toBe(move);
    expect(asJson(null)).toBeNull();
  });
});
