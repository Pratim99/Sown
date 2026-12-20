/**
 * Unit tests for players who leave a game (src/shared/presence.ts and
 * server/game/abandon.ts) with an in-memory store whose clock the test moves:
 * idle time counts only in the player's own turn, activity reports keep a
 * player in the game, and leaving loses a casual game or forfeits a whole
 * ranked match. The same rules run on a real database in
 * abandon.integration.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { legalMoves } from '../../src/core';
import { claimAbandon, reportActivity } from '../../server/game/abandon';
import { parseRequest } from '../../server/game/handler';
import { ServiceError, createGame, joinGame, playMove } from '../../server/game/service';
import { IDLE_LIMIT_MS, SERVER_IDLE_LIMIT_MS, hasLeft, idleSinceMs, mayHaveLeft } from '../../src/shared/presence';
import { replay, type OnlineGame } from '../../src/shared/protocol';
import { MemoryStore } from './memoryStore';

/** A fixed start time. */
const T0 = Date.parse('2026-12-17T12:00:00Z');

/** Expects `promise` to reject with a ServiceError carrying `code`. */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof ServiceError && e.code === code);
}

/** An active game between alice (Dark) and bob (Light), with a clock the test moves. */
async function started(mode: 'casual' | 'ranked') {
  const clock = { t: T0 };
  const store = new MemoryStore(() => clock.t);
  const created = await createGame(store, 'alice', 0, Math.random, mode);
  const game = await joinGame(store, 'bob', created.code);
  /** Asks the server, as `user`, to end the game because the other player left. */
  const claim = (user: string, g: OnlineGame = game) => claimAbandon(store, user, g.id, () => clock.t);
  return { store, clock, game, claim };
}

describe('idle rules', () => {
  it('counts idle time from the later of the turn start and the last activity', () => {
    const game = { turn_started_at: new Date(T0).toISOString() };
    expect(idleSinceMs(game, null, T0 + 30_000)).toBe(30_000);
    expect(idleSinceMs(game, new Date(T0 + 20_000).toISOString(), T0 + 30_000)).toBe(10_000);
    // Activity before the turn started does not shorten the turn's allowance.
    expect(idleSinceMs(game, new Date(T0 - 60_000).toISOString(), T0 + 30_000)).toBe(30_000);
  });

  it('never counts someone as gone before 2 minutes, and does once the server limit passes', () => {
    const game = { turn_started_at: new Date(T0).toISOString() };
    expect(SERVER_IDLE_LIMIT_MS).toBeGreaterThan(IDLE_LIMIT_MS);
    expect(hasLeft(game, null, T0 + IDLE_LIMIT_MS)).toBe(false);
    expect(hasLeft(game, null, T0 + SERVER_IDLE_LIMIT_MS + 1)).toBe(true);
    expect(mayHaveLeft(game, T0 + SERVER_IDLE_LIMIT_MS + 1)).toBe(true);
    expect(mayHaveLeft(game, T0 + 60_000)).toBe(false);
  });
});

describe('leaving a game', () => {
  it('lets the waiting player end a casual game whose mover left', async () => {
    const { clock, claim } = await started('casual');
    // Alice (Dark, to move) never touches the page. Before the limit Bob is refused...
    clock.t = T0 + IDLE_LIMIT_MS;
    await expectCode(claim('bob'), 'conflict');
    // ...after it, he wins the game.
    clock.t = T0 + SERVER_IDLE_LIMIT_MS + 1;
    expect(await claim('bob')).toMatchObject({ status: 'finished', result: { winner: 1, reason: 'abandon' } });
  });

  it('keeps a player who is using the page in the game', async () => {
    const { store, clock, game, claim } = await started('casual');
    for (let t = 10_000; t <= 10 * 60_000; t += 10_000) {
      clock.t = T0 + t;
      await reportActivity(store, 'alice', game.id);
    }
    await expectCode(claim('bob'), 'conflict');
    // She stops: two minutes and a bit later she has left.
    clock.t += SERVER_IDLE_LIMIT_MS + 1;
    expect(await claim('bob')).toMatchObject({ result: { winner: 1, reason: 'abandon' } });
  });

  it('never counts the waiting player\'s idle time', async () => {
    const { store, clock, game, claim } = await started('casual');
    // Alice plays her turn after a long think while Bob, waiting, touches nothing.
    clock.t = T0 + 5 * 60_000;
    await reportActivity(store, 'alice', game.id);
    let g = await playMove(store, 'alice', game.id, 0, legalMoves(replay([]))[0], () => clock.t);
    g = await playMove(store, 'alice', game.id, 1, legalMoves(replay(g.moves))[0], () => clock.t);
    // Bob now has his own two minutes from the start of his turn, and Alice cannot claim before then.
    clock.t += 60_000;
    await expectCode(claim('alice', g), 'conflict');
    // The player to move cannot claim, and an onlooker cannot either.
    await expectCode(claim('bob', g), 'conflict');
    await expect(claimAbandon(store, 'carol', g.id, () => clock.t)).rejects.toMatchObject({ code: 'forbidden' });
    clock.t += SERVER_IDLE_LIMIT_MS;
    expect(await claim('alice', g)).toMatchObject({ result: { winner: 0, reason: 'abandon' } });
  });

  it('forfeits the whole ranked match, so the rating goes to the player who stayed', async () => {
    const { store, clock, game, claim } = await started('ranked');
    clock.t = T0 + SERVER_IDLE_LIMIT_MS + 1;
    const ended = await claim('bob');
    expect(ended).toMatchObject({ status: 'finished', result: { winner: 1, reason: 'abandon' }, next_game: null });
    // Alice is player A; Bob (B) wins the match at once, with no further games to sit through.
    expect(store.matches.get(game.match_id!)).toMatchObject({ status: 'finished', result: { winner: 'b' } });
  });

  it('accepts activity only from seated players of active games', async () => {
    const { store, clock, game, claim } = await started('casual');
    await expect(reportActivity(store, 'carol', game.id)).rejects.toMatchObject({ code: 'forbidden' });
    clock.t = T0 + SERVER_IDLE_LIMIT_MS + 1;
    await claim('bob');
    await expectCode(reportActivity(store, 'alice', game.id), 'conflict');
    expect(parseRequest({ action: 'active', gameId: game.id })).toEqual({ action: 'active', gameId: game.id });
    expect(parseRequest({ action: 'abandon' })).toBeNull();
  });
});
