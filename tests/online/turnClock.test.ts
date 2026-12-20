/**
 * The chess clocks of online games (src/shared/turnClock.ts, enforced in
 * server/game/service.ts and server/game/timeout.ts): casual 15 min + 10 s,
 * ranked 10 min + 5 s. A player's clock runs only on their own turn, each sow
 * that ends a turn charges the time used and adds the increment, a late move
 * loses on time, and either player can end a game whose clock ran out.
 */
import { describe, expect, it } from 'vitest';
import { legalMoves } from '../../src/core';
import { parseRequest } from '../../server/game/handler';
import { ServiceError, createGame, joinGame, playMove, secureRandom } from '../../server/game/service';
import { claimTimeout } from '../../server/game/timeout';
import { replay, type OnlineGame } from '../../src/shared/protocol';
import {
  CLOCK_GRACE_SECONDS, TIME_CONTROLS, describeTimeControl, formatClock, timeLeft, turnTimeLeft, turnTimedOut,
} from '../../src/shared/turnClock';
import type { GameMode } from '../../src/shared/match';
import { MemoryStore } from './memoryStore';

/** Expects `promise` to reject with a ServiceError carrying `code`. */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof ServiceError && e.code === code);
}

/** A settable fake clock, shared by the store (the database's now()) and the service. */
function fakeClock(start = Date.parse('2026-12-15T12:00:00.000Z')) {
  const clock = { t: start, now: () => clock.t };
  return clock;
}

/** Creates a store with an active game of `mode`: alice is Dark, bob is Light. */
async function activeGame(mode: GameMode = 'casual') {
  const clock = fakeClock();
  const store = new MemoryStore(clock.now);
  const created = await createGame(store, 'alice', 0, secureRandom, mode);
  return { clock, store, game: await joinGame(store, 'bob', created.code) };
}

/** The first legal half-move in `game`. */
function firstMove(game: OnlineGame) {
  return legalMoves(replay(game.moves))[0];
}

const CASUAL = TIME_CONTROLS.casual;
const RANKED = TIME_CONTROLS.ranked;
const GRACE_MS = CLOCK_GRACE_SECONDS * 1000;

describe('clock arithmetic', () => {
  it('uses 15+10 for casual games and 10+5 for ranked ones', () => {
    expect(CASUAL).toEqual({ baseMs: 15 * 60_000, incrementMs: 10_000 });
    expect(RANKED).toEqual({ baseMs: 10 * 60_000, incrementMs: 5_000 });
    expect(describeTimeControl(CASUAL)).toBe('15+10');
    expect(describeTimeControl(RANKED)).toBe('10+5');
  });

  it('runs only the clock of the player to move, with a few seconds of grace', () => {
    const game = { turn_started_at: '2026-12-15T12:00:00.000Z', to_move: 0 as const, clock_ms: [60_000, 90_000] as [number, number] };
    const start = Date.parse(game.turn_started_at);
    expect(timeLeft(game, 0, start + 20_000)).toBe(40_000);
    expect(timeLeft(game, 1, start + 20_000)).toBe(90_000);
    expect(turnTimeLeft(game, start + 20_000)).toBe(40_000);
    expect(turnTimedOut(game, start + 60_000)).toBe(false);
    expect(turnTimedOut(game, start + 60_000 + GRACE_MS)).toBe(false);
    expect(turnTimedOut(game, start + 60_000 + GRACE_MS + 1)).toBe(true);
    expect(formatClock(61_000)).toBe('1:01');
    expect(formatClock(60_500)).toBe('1:01');
    expect(formatClock(-3_000)).toBe('0:00');
  });
});

describe('clocks on the server', () => {
  it('gives each new game the full clock of its mode', async () => {
    expect((await activeGame('casual')).game).toMatchObject({ mode: 'casual', clock_ms: [CASUAL.baseMs, CASUAL.baseMs], increment_ms: CASUAL.incrementMs });
    expect((await activeGame('ranked')).game).toMatchObject({ mode: 'ranked', clock_ms: [RANKED.baseMs, RANKED.baseMs], increment_ms: RANKED.incrementMs });
  });

  it('charges a whole turn to the mover when the sow ends it, and adds the increment', async () => {
    const { clock, store, game } = await activeGame('ranked');
    clock.t += 30_000;
    // Placing does not stop the clock; the sow that ends the turn does.
    const placed = await playMove(store, 'alice', game.id, 0, firstMove(game), clock.now);
    expect(placed.turn_started_at).toBe(game.turn_started_at);
    expect(placed.clock_ms).toEqual([RANKED.baseMs, RANKED.baseMs]);
    clock.t += 15_000;
    const sown = await playMove(store, 'alice', game.id, 1, firstMove(placed), clock.now);
    expect(sown.to_move).toBe(1);
    expect(sown.clock_ms).toEqual([RANKED.baseMs - 45_000 + RANKED.incrementMs, RANKED.baseMs]);
    expect(Date.parse(sown.turn_started_at)).toBe(clock.t);

    // Now Light's clock runs and Dark's stands still.
    clock.t += 7_000;
    expect(timeLeft(sown, 0, clock.t)).toBe(RANKED.baseMs - 40_000);
    expect(timeLeft(sown, 1, clock.t)).toBe(RANKED.baseMs - 7_000);
  });

  it('lets fast play build up time beyond the starting clock', async () => {
    const { clock, store } = await activeGame('casual');
    let game = [...store.games.values()][0];
    for (let half = 0; half < 8; half++) {
      clock.t += 1_000;
      const user = replay(game.moves).toMove === 0 ? 'alice' : 'bob';
      game = await playMove(store, user, game.id, game.move_count, firstMove(game), clock.now);
    }
    // Two turns each, two seconds per turn, ten seconds back per turn.
    expect(game.clock_ms).toEqual([CASUAL.baseMs + 2 * 8_000, CASUAL.baseMs + 2 * 8_000]);
  });

  it('refuses a late move and ends the game as a loss on time', async () => {
    const { clock, store, game } = await activeGame();
    clock.t += CASUAL.baseMs + GRACE_MS + 1;
    await expectCode(playMove(store, 'alice', game.id, 0, firstMove(game), clock.now), 'conflict');
    expect(store.games.get(game.id)).toMatchObject({ status: 'finished', move_count: 0, result: { winner: 1, reason: 'timeout' } });
  });

  it('accepts a move inside the grace period', async () => {
    const { clock, store, game } = await activeGame();
    clock.t += CASUAL.baseMs + GRACE_MS;
    const placed = await playMove(store, 'alice', game.id, 0, firstMove(game), clock.now);
    expect(placed.status).toBe('active');
    const sown = await playMove(store, 'alice', game.id, 1, firstMove(placed), clock.now);
    // An overdrawn clock counts as empty before the increment is added.
    expect(sown.clock_ms[0]).toBe(CASUAL.incrementMs);
  });

  it('lets either seated player end a game once the clock has run out, and nobody before', async () => {
    const { clock, store, game } = await activeGame();
    clock.t += CASUAL.baseMs;
    await expectCode(claimTimeout(store, 'bob', game.id, clock.now), 'conflict');
    clock.t += GRACE_MS + 1;
    await expectCode(claimTimeout(store, 'carol', game.id, clock.now), 'forbidden');
    expect(store.games.get(game.id)!.status).toBe('active');

    // The player who ran out of time may ask too (their browser does, when the countdown ends).
    const ended = await claimTimeout(store, 'alice', game.id, clock.now);
    expect(ended).toMatchObject({ status: 'finished', result: { winner: 1, reason: 'timeout' } });
    await expectCode(claimTimeout(store, 'bob', game.id, clock.now), 'conflict');
  });

  it('times out the player to move, using their own remaining clock', async () => {
    const { clock, store, game } = await activeGame();
    clock.t += 60_000;
    let g = await playMove(store, 'alice', game.id, 0, firstMove(game), clock.now);
    g = await playMove(store, 'alice', game.id, 1, firstMove(g), clock.now);
    expect(g.to_move).toBe(1);
    // Light has the full 15 minutes; Dark's minute is spent but not Light's.
    clock.t += CASUAL.baseMs - 1_000;
    await expectCode(claimTimeout(store, 'alice', game.id, clock.now), 'conflict');
    clock.t += 1_000 + GRACE_MS + 1;
    const ended = await claimTimeout(store, 'alice', game.id, clock.now);
    expect(ended.result).toEqual({ winner: 0, reason: 'timeout' });
  });

  it('accepts the timeout request in the HTTP protocol', () => {
    expect(parseRequest({ action: 'timeout', gameId: 'g1' })).toEqual({ action: 'timeout', gameId: 'g1' });
    expect(parseRequest({ action: 'timeout' })).toBeNull();
  });
});
