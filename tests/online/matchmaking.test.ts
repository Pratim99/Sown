/**
 * Unit tests for matchmaking: the pairing rules shared by browser and server
 * (src/online/matchmaking.ts), the server's seek / unseek flow
 * (server/game/matchmaking.ts) over an in-memory queue, and the requests
 * through the HTTP handler. The same flows run against a real database in
 * matchmaking.integration.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { handleRequest, parseRequest } from '../../server/game/handler';
import { seek, unseek, type SeekOutcome } from '../../server/game/matchmaking';
import { ServiceError, createGame, joinGame, resign } from '../../server/game/service';
import {
  HEARTBEAT_MS, MAX_ACTIVE_GAMES_TO_SEEK, STALE_AFTER_MS, canPair, pickOpponent, ratingRange, type QueueEntry,
} from '../../src/online/matchmaking';
import type { OnlineGame } from '../../src/online/protocol';
import { TIME_CONTROLS } from '../../src/online/turnClock';
import { MemoryQueue } from './memoryQueue';
import { MemoryRateLimiter } from './memoryRateLimiter';
import { MemoryStore } from './memoryStore';

/** A fixed start time for tests that move the clock. */
const T0 = Date.parse('2026-12-15T12:00:00Z');

/** A queue entry for `user` who joined `joinedAgo` ms before T0 and checked in `seenAgo` ms before T0. */
function entry(user: string, rating: number, mode: 'casual' | 'ranked' = 'ranked', joinedAgo = 0, seenAgo = 0): QueueEntry {
  return {
    user_id: user, mode, rating, game_id: null,
    joined_at: new Date(T0 - joinedAgo).toISOString(), seen_at: new Date(T0 - seenAgo).toISOString(),
  };
}

/** A store and queue whose clock the test moves, with the given ratings. */
function setup(ratings: Record<string, number> = {}): { store: MemoryStore; queue: MemoryQueue; clock: { t: number } } {
  const clock = { t: T0 };
  const store = new MemoryStore(() => clock.t);
  const queue = new MemoryQueue(store, new Map(Object.entries(ratings)));
  return { store, queue, clock };
}

/** The game in `outcome`, failing the test if there is none. */
function gameOf(outcome: SeekOutcome): OnlineGame {
  if (!('game' in outcome)) throw new Error(`expected a game, got ${JSON.stringify(outcome)}`);
  return outcome.game;
}

/** Expects `promise` to reject with a ServiceError carrying `code`. */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof ServiceError && e.code === code);
}

describe('pairing rules', () => {
  it('widens the ranked rating range while a player waits, then accepts anyone', () => {
    expect(ratingRange(0)).toBe(100);
    expect(ratingRange(4_999)).toBe(100);
    expect(ratingRange(5_000)).toBe(150);
    expect(ratingRange(30_000)).toBe(400);
    expect(ratingRange(59_999)).toBe(650);
    expect(ratingRange(60_000)).toBeNull();
  });

  it('pairs only when each player is inside the other\'s range', () => {
    const now = T0;
    expect(canPair(entry('a', 1200), entry('b', 1300), now)).toBe(true);
    expect(canPair(entry('a', 1200), entry('b', 1301), now)).toBe(false);
    // A has waited 30 s (range 400) but B just arrived (range 100): not yet.
    expect(canPair(entry('a', 1200, 'ranked', 30_000), entry('b', 1450), now)).toBe(false);
    // Both have waited 30 s: 250 apart is fine.
    expect(canPair(entry('a', 1200, 'ranked', 30_000), entry('b', 1450, 'ranked', 30_000), now)).toBe(true);
    // After a minute each, any gap.
    expect(canPair(entry('a', 800, 'ranked', 60_000), entry('b', 2400, 'ranked', 60_000), now)).toBe(true);
  });

  it('ignores ratings in casual, and never pairs a player with themself, across modes or with someone gone', () => {
    expect(canPair(entry('a', 800, 'casual'), entry('b', 2400, 'casual'), T0)).toBe(true);
    expect(canPair(entry('a', 1200), entry('a', 1200), T0)).toBe(false);
    expect(canPair(entry('a', 1200, 'casual'), entry('b', 1200, 'ranked'), T0)).toBe(false);
    expect(canPair(entry('a', 1200), entry('b', 1200, 'ranked', 0, STALE_AFTER_MS + 1), T0)).toBe(false);
    expect(canPair(entry('a', 1200), { ...entry('b', 1200), game_id: 'g1' }, T0)).toBe(false);
  });

  it('prefers the closest rating in ranked and the longest wait in casual', () => {
    const me = entry('me', 1200, 'ranked', 30_000);
    const far = entry('far', 1350, 'ranked', 40_000);
    const near = entry('near', 1180, 'ranked', 30_000);
    const nearOlder = entry('nearOlder', 1220, 'ranked', 35_000);
    expect(pickOpponent(me, [far, near, nearOlder], T0)?.user_id).toBe('nearOlder');
    expect(pickOpponent(me, [far], T0)?.user_id).toBe('far');
    expect(pickOpponent(entry('me', 1200), [entry('x', 1500)], T0)).toBeNull();

    const casual = entry('me', 1200, 'casual');
    const newer = entry('newer', 1200, 'casual', 1_000);
    const oldest = entry('oldest', 2000, 'casual', 9_000);
    expect(pickOpponent(casual, [newer, oldest], T0)?.user_id).toBe('oldest');
  });
});

describe('seek and unseek', () => {
  it('pairs two ranked players into game 1 of a new match with random colours and ranked clocks', async () => {
    const { store, queue, clock } = setup();
    expect(await seek(store, queue, 'alice', 'ranked', () => 0.9, () => clock.t)).toMatchObject({ seeking: { mode: 'ranked', rating: 1200, range: 100 } });
    clock.t += 1_000;
    // Bob's random draw makes him Dark; Alice waited longer, so she is player A.
    const game = gameOf(await seek(store, queue, 'bob', 'ranked', () => 0.1, () => clock.t));
    expect(game).toMatchObject({
      status: 'active', mode: 'ranked', dark: 'bob', light: 'alice', created_by: 'alice', match_game: 1, code: '',
      clock_ms: [TIME_CONTROLS.ranked.baseMs, TIME_CONTROLS.ranked.baseMs], increment_ms: TIME_CONTROLS.ranked.incrementMs,
    });
    expect(store.matches.get(game.match_id!)).toMatchObject({ player_a: 'alice', player_b: 'bob', a_first_side: 1, current_game: game.id });

    // Alice's next check-in hands her the same game and clears her place.
    expect(gameOf(await seek(store, queue, 'alice', 'ranked', Math.random, () => clock.t))).toMatchObject({ id: game.id });
    expect(queue.rows.size).toBe(0);
  });

  it('pairs casual players first come, first served, regardless of rating', async () => {
    const { store, queue, clock } = setup({ low: 800, high: 2400, mid: 1500 });
    await seek(store, queue, 'low', 'casual', Math.random, () => clock.t);
    clock.t += 1_000;
    await seek(store, queue, 'mid', 'ranked', Math.random, () => clock.t); // a ranked seeker is not a casual opponent
    const game = gameOf(await seek(store, queue, 'high', 'casual', Math.random, () => clock.t));
    expect(new Set([game.dark, game.light])).toEqual(new Set(['low', 'high']));
    expect(game).toMatchObject({ mode: 'casual', match_id: null, clock_ms: [TIME_CONTROLS.casual.baseMs, TIME_CONTROLS.casual.baseMs] });
  });

  it('waits for the rating range to widen before pairing distant ranked players', async () => {
    const { store, queue, clock } = setup({ alice: 1200, bob: 1500 });
    await seek(store, queue, 'alice', 'ranked', Math.random, () => clock.t);
    expect(await seek(store, queue, 'bob', 'ranked', Math.random, () => clock.t)).toMatchObject({ seeking: { range: 100 } });
    // Both keep checking in. 300 apart needs a range of 300 each: 20 s of waiting.
    for (let t = HEARTBEAT_MS; t < 20_000; t += HEARTBEAT_MS) {
      clock.t = T0 + t;
      expect('seeking' in await seek(store, queue, 'alice', 'ranked', Math.random, () => clock.t)).toBe(true);
      expect('seeking' in await seek(store, queue, 'bob', 'ranked', Math.random, () => clock.t)).toBe(true);
    }
    clock.t = T0 + 20_000;
    const game = gameOf(await seek(store, queue, 'alice', 'ranked', Math.random, () => clock.t));
    expect(new Set([game.dark, game.light])).toEqual(new Set(['alice', 'bob']));
  });

  it('leaves out players who stopped checking in, and starts them over when they return', async () => {
    const { store, queue, clock } = setup();
    await seek(store, queue, 'alice', 'ranked', Math.random, () => clock.t);
    clock.t += STALE_AFTER_MS + 1_000;
    expect(await seek(store, queue, 'bob', 'ranked', Math.random, () => clock.t)).toMatchObject({ seeking: { waitedMs: 0 } });
    // Alice is back: her wait starts again, and now she and Bob are paired.
    const game = gameOf(await seek(store, queue, 'alice', 'ranked', Math.random, () => clock.t));
    expect(new Set([game.dark, game.light])).toEqual(new Set(['alice', 'bob']));
  });

  it('keeps a player\'s place and waiting time while they check in', async () => {
    const { store, queue, clock } = setup();
    await seek(store, queue, 'alice', 'ranked', Math.random, () => clock.t);
    clock.t += 12_000;
    expect(await seek(store, queue, 'alice', 'ranked', Math.random, () => clock.t)).toMatchObject({ seeking: { waitedMs: 12_000, range: 200 } });
    // Switching game type starts a new wait.
    expect(await seek(store, queue, 'alice', 'casual', Math.random, () => clock.t)).toMatchObject({ seeking: { mode: 'casual', waitedMs: 0, range: null } });
  });

  it('never pairs a player with themself', async () => {
    const { store, queue, clock } = setup();
    for (let i = 0; i < 3; i++) expect('seeking' in await seek(store, queue, 'alice', 'ranked', Math.random, () => clock.t)).toBe(true);
    expect(queue.rows.size).toBe(1);
    expect(store.games.size).toBe(0);
    expect(await queue.pair('alice', 'alice', { mode: 'ranked', callerSide: 0, clock_ms: [1, 1], increment_ms: 0 })).toBeNull();
  });

  it('lets a player cancel, after which nobody is paired with them', async () => {
    const { store, queue, clock } = setup();
    await seek(store, queue, 'alice', 'casual', Math.random, () => clock.t);
    expect(await unseek(store, queue, 'alice')).toEqual({ seeking: null });
    expect(await seek(store, queue, 'bob', 'casual', Math.random, () => clock.t)).toMatchObject({ seeking: { mode: 'casual' } });
    expect(store.games.size).toBe(0);
    // Cancelling when not searching is harmless.
    expect(await unseek(store, queue, 'carol')).toEqual({ seeking: null });
  });

  it('hands over the game when a cancel arrives just after a pairing', async () => {
    const { store, queue, clock } = setup();
    await seek(store, queue, 'alice', 'casual', Math.random, () => clock.t);
    const game = gameOf(await seek(store, queue, 'bob', 'casual', Math.random, () => clock.t));
    expect(gameOf(await unseek(store, queue, 'alice'))).toMatchObject({ id: game.id });
    expect(queue.rows.size).toBe(0);
  });

  it('does not hand over a paired game that has already ended', async () => {
    const { store, queue, clock } = setup();
    await seek(store, queue, 'alice', 'casual', Math.random, () => clock.t);
    const game = gameOf(await seek(store, queue, 'bob', 'casual', Math.random, () => clock.t));
    await resign(store, 'bob', game.id);
    // Alice was away; her next search starts afresh instead of reopening the finished game.
    expect(await seek(store, queue, 'alice', 'casual', Math.random, () => clock.t)).toMatchObject({ seeking: { mode: 'casual', waitedMs: 0 } });
  });

  it('refuses a ranked search during a ranked match, and too many games at once', async () => {
    const { store, queue, clock } = setup();
    await seek(store, queue, 'alice', 'ranked', Math.random, () => clock.t);
    gameOf(await seek(store, queue, 'bob', 'ranked', Math.random, () => clock.t));
    await expectCode(seek(store, queue, 'bob', 'ranked', Math.random, () => clock.t), 'conflict');
    // Casual is still allowed next to a ranked match...
    expect('seeking' in await seek(store, queue, 'bob', 'casual', Math.random, () => clock.t)).toBe(true);
    await unseek(store, queue, 'bob');
    // ...until the player has MAX_ACTIVE_GAMES_TO_SEEK games going.
    for (let i = 1; i < MAX_ACTIVE_GAMES_TO_SEEK; i++) {
      const created = await createGame(store, `friend${i}`, 0);
      await joinGame(store, 'bob', created.code);
    }
    await expectCode(seek(store, queue, 'bob', 'casual', Math.random, () => clock.t), 'conflict');
    expect(queue.rows.has('bob')).toBe(false);
  });

  it('never offers a player who is already paired to someone else', async () => {
    const { store, queue, clock } = setup();
    await seek(store, queue, 'alice', 'casual', Math.random, () => clock.t);
    await seek(store, queue, 'bob', 'casual', () => 0.5, () => clock.t).then(gameOf);
    // Carol arrives; Alice and Bob are already paired, so she waits rather than taking either.
    expect(await seek(store, queue, 'carol', 'casual', Math.random, () => clock.t)).toMatchObject({ seeking: { mode: 'casual' } });
    expect(store.games.size).toBe(1);
  });
});

describe('seek races', () => {
  it('hands over the game when another player pairs with us between our check-in and joining the queue', async () => {
    const { store, queue, clock } = setup();
    await seek(store, queue, 'alice', 'casual', Math.random, () => clock.t);
    // Alice's next check-in finds nothing waiting, but Bob pairs with her just before she re-enters the queue.
    const realEnter = queue.enter.bind(queue);
    let raced = false;
    queue.enter = async (userId, mode, staleAfterMs) => {
      if (userId === 'alice' && !raced) {
        raced = true;
        await seek(store, queue, 'bob', 'casual', Math.random, () => clock.t);
      }
      return realEnter(userId, mode, staleAfterMs);
    };
    const outcome = gameOf(await seek(store, queue, 'alice', 'casual', Math.random, () => clock.t));
    expect(outcome).toMatchObject({ status: 'active' });
    expect([outcome.dark, outcome.light].sort()).toEqual(['alice', 'bob']);
    // Exactly one game exists and Alice's queue entry was collected.
    expect(store.games.size).toBe(1);
    expect(queue.rows.has('alice')).toBe(false);
  });

  it('takes the game someone else made with us when our own pairing attempt loses a race', async () => {
    const { store, queue, clock } = setup();
    await seek(store, queue, 'alice', 'casual', Math.random, () => clock.t);
    const realPair = queue.pair.bind(queue);
    queue.pair = async (callerId, otherId, spec) => {
      // While Bob tries to pair with Alice, Alice's own check-in pairs her with Bob first.
      if (callerId === 'bob') {
        expect(await realPair('alice', 'bob', { ...spec, callerSide: 0 })).not.toBeNull();
        return null;
      }
      return realPair(callerId, otherId, spec);
    };
    const game = gameOf(await seek(store, queue, 'bob', 'casual', Math.random, () => clock.t));
    expect(game).toMatchObject({ dark: 'alice', light: 'bob', status: 'active' });
    // One game, and nobody is left in the queue thinking they are still searching.
    expect(store.games.size).toBe(1);
    expect(queue.rows.size).toBe(0);
  });
});

describe('matchmaking requests through the handler', () => {
  /** A handler over one shared store, queue and rate limiter; `call` sends `body` as `user`. */
  function server() {
    const store = new MemoryStore();
    const queue = new MemoryQueue(store);
    const limiter = new MemoryRateLimiter();
    /** Sends one request as `user` and returns the status and JSON body. */
    const call = async (user: string, body: unknown) => {
      const res = await handleRequest(new Request('http://local/game', {
        method: 'POST', headers: { Authorization: `Bearer token-${user}` }, body: JSON.stringify(body),
      }), { store, queue, rateLimiter: limiter, authenticate: async (t) => t.slice(6) });
      return { status: res.status, json: await res.json() as any };
    };
    return { call, limiter };
  }

  it('parses seek and unseek, rejecting unknown game types', () => {
    expect(parseRequest({ action: 'seek', mode: 'ranked' })).toEqual({ action: 'seek', mode: 'ranked' });
    expect(parseRequest({ action: 'seek', mode: 'blitz' })).toBeNull();
    expect(parseRequest({ action: 'seek' })).toBeNull();
    expect(parseRequest({ action: 'unseek', extra: 1 })).toEqual({ action: 'unseek' });
  });

  it('answers a search with its status, then with the game', async () => {
    const { call } = server();
    expect(await call('alice', { action: 'seek', mode: 'casual' })).toMatchObject({ status: 200, json: { seeking: { mode: 'casual', range: null } } });
    const paired = await call('bob', { action: 'seek', mode: 'casual' });
    expect(paired).toMatchObject({ status: 200, json: { game: { status: 'active', mode: 'casual' } } });
    expect(await call('alice', { action: 'seek', mode: 'casual' })).toMatchObject({ json: { game: { id: paired.json.game.id } } });
    expect(await call('alice', { action: 'unseek' })).toMatchObject({ status: 200, json: { seeking: null } });
    expect(await call('bob', { action: 'seek', mode: 'blitz' })).toMatchObject({ status: 400 });
  });

  it('rate-limits matchmaking on its own budget', async () => {
    const { call, limiter } = server();
    for (let i = 0; i < 30; i++) expect((await call('spammer', { action: i % 2 ? 'unseek' : 'seek', mode: 'casual' })).status).toBe(200);
    expect(await call('spammer', { action: 'seek', mode: 'casual' })).toMatchObject({ status: 429, json: { error: { code: 'rate_limited' } } });
    expect(limiter.hits('spammer', 'seek')).toBe(31);
    // Other actions still work: only the matchmaking budget is used up.
    expect((await call('spammer', { action: 'create', side: 0 })).status).toBe(200);
  });
});
