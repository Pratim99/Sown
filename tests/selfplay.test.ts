/**
 * Self-play tests: complete games between AI levels must finish with a
 * valid result, medium must beat easy and hard must beat easy in most
 * games. All games are seeded (and hard runs at a fixed depth) so the suite
 * is reproducible.
 */
import { describe, expect, it } from 'vitest';
import { playGame } from './helpers';

describe('self-play', () => {
  it('easy vs medium: 10 games (alternating colours) all finish, medium wins most', () => {
    let mediumWins = 0;
    for (let g = 0; g < 10; g++) {
      const mediumDark = g % 2 === 0;
      const { result, turns } = playGame(mediumDark ? 'medium' : 'easy', mediumDark ? 'easy' : 'medium', 500 + g);
      expect(['wells', 'squares', 'beads', 'draw']).toContain(result.reason);
      expect(turns).toBeLessThanOrEqual(76);
      if (result.winner !== null && (result.winner === 0) === mediumDark) mediumWins++;
    }
    expect(mediumWins).toBeGreaterThanOrEqual(7);
  }, 60_000);

  it('hard vs easy: 4 games (alternating colours) all finish, hard wins at least 3', () => {
    // Hard is held to a fixed depth with a generous time budget, so the games do not depend on machine speed.
    let hardWins = 0;
    for (let g = 0; g < 4; g++) {
      const hardDark = g % 2 === 0;
      const { result, turns } = playGame(hardDark ? 'hard' : 'easy', hardDark ? 'easy' : 'hard', 900 + g, 2, {
        hard: { timeMs: 60_000, maxDepth: 2 },
      });
      expect(turns).toBeLessThanOrEqual(76);
      if (result.winner !== null && (result.winner === 0) === hardDark) hardWins++;
    }
    expect(hardWins).toBeGreaterThanOrEqual(3);
  }, 60_000);
});
