/**
 * Rematches on the server (server/game/rematch.ts) with the in-memory store:
 * who may offer one and when, colours swapping, accepting, declining,
 * withdrawing, both players asking at once, and ranked rematches starting a
 * new match. The database version is checked in rematch.integration.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { offerRematch, acceptRematch } from '../../server/game/rematch';
import { ServiceError, cancelGame, createGame, joinGame, resign, secureRandom } from '../../server/game/service';
import { bucketsFor } from '../../server/game/rateLimit';
import { parseRequest } from '../../server/game/handler';
import { isNewer, type OnlineGame } from '../../src/shared/protocol';
import { MemoryStore } from './memoryStore';

/** Expects `promise` to reject with a ServiceError carrying `code`. */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof ServiceError && e.code === code);
}

/** A casual game alice (Dark) won because bob resigned. */
async function finishedCasual(): Promise<{ store: MemoryStore; game: OnlineGame }> {
  const store = new MemoryStore();
  const created = await createGame(store, 'alice', 0);
  await joinGame(store, 'bob', created.code);
  const game = await resign(store, 'bob', created.id);
  return { store, game };
}

describe('rematches', () => {
  it('offers a rematch with colours swapped, which only the opponent can join', async () => {
    const { store, game } = await finishedCasual();
    const offer = await offerRematch(store, 'bob', game.id);
    // Bob was Light, so he plays Dark now; Alice's seat waits for her.
    expect(offer).toMatchObject({
      status: 'waiting', mode: 'casual', created_by: 'bob', invited: 'alice', dark: 'bob', light: null, rematch_of: game.id, code: '',
    });
    const old = (await store.getGame(game.id))!;
    expect(old.rematch_game).toBe(offer.id);
    // The finished game's live update carries the offer, and is newer than what the screens hold.
    expect(isNewer(old, game)).toBe(true);

    await expectCode(acceptRematch(store, 'carol', offer.id), 'forbidden');
    const started = await acceptRematch(store, 'alice', offer.id);
    expect(started).toMatchObject({ status: 'active', dark: 'bob', light: 'alice' });
    // Accepting again just returns the game.
    expect((await acceptRematch(store, 'alice', offer.id)).status).toBe('active');
  });

  it('accepts the other offer when both players ask at once', async () => {
    const { store, game } = await finishedCasual();
    const offer = await offerRematch(store, 'alice', game.id);
    const started = await offerRematch(store, 'bob', game.id);
    expect(started).toMatchObject({ id: offer.id, status: 'active', dark: 'bob', light: 'alice' });
    // Asking twice yourself returns your own offer, not a second one.
    expect((await offerRematch(store, 'alice', game.id)).id).toBe(offer.id);
    expect([...store.games.values()].filter((g) => g.rematch_of === game.id)).toHaveLength(1);
  });

  it('lets the invited player decline and the offering player withdraw', async () => {
    const declined = await finishedCasual();
    const offer = await offerRematch(declined.store, 'alice', declined.game.id);
    await expectCode(cancelGame(declined.store, 'carol', offer.id), 'forbidden');
    expect((await cancelGame(declined.store, 'bob', offer.id)).status).toBe('aborted');
    await expectCode(acceptRematch(declined.store, 'bob', offer.id), 'conflict');
    // Asking again after a decline does not start a second offer.
    await expectCode(offerRematch(declined.store, 'bob', declined.game.id), 'conflict');

    const withdrawn = await finishedCasual();
    const offer2 = await offerRematch(withdrawn.store, 'alice', withdrawn.game.id);
    expect((await cancelGame(withdrawn.store, 'alice', offer2.id)).status).toBe('aborted');
    await expectCode(acceptRematch(withdrawn.store, 'bob', offer2.id), 'conflict');
  });

  it('is only for players, only once the game is over, and not joinable by invite code', async () => {
    const store = new MemoryStore();
    const created = await createGame(store, 'alice', 0);
    const active = await joinGame(store, 'bob', created.code);
    await expectCode(offerRematch(store, 'alice', active.id), 'conflict');
    const over = await resign(store, 'bob', active.id);
    await expectCode(offerRematch(store, 'carol', over.id), 'forbidden');
    const offer = await offerRematch(store, 'alice', over.id);
    // Even with the row in hand, a third player cannot take the seat by joining.
    store.games.get(offer.id)!.code = 'ABCDEF';
    await expectCode(joinGame(store, 'carol', 'ABCDEF'), 'forbidden');
  });

  it('starts a new ranked match from the last game of a finished one, not from a match still going on', async () => {
    const store = new MemoryStore();
    const created = await createGame(store, 'alice', 0, secureRandom, 'ranked');
    let game = await joinGame(store, 'bob', created.code);
    const firstMatch = game.match_id;
    game = await resign(store, 'bob', game.id);
    // Game 1 has a successor: the match is not over.
    await expectCode(offerRematch(store, 'alice', game.id), 'conflict');
    const last = await resign(store, 'alice', game.next_game!, true);
    expect(store.matches.get(firstMatch!)!.status).toBe('finished');

    const offer = await offerRematch(store, 'bob', last.id);
    expect(offer).toMatchObject({ mode: 'ranked', created_by: 'bob' });
    const started = await acceptRematch(store, 'alice', offer.id);
    expect(started).toMatchObject({ status: 'active', match_game: 1 });
    expect(started.match_id).not.toBe(firstMatch);
    // The player who offered is player A of the new match.
    expect(store.matches.get(started.match_id!)).toMatchObject({ player_a: 'bob', player_b: 'alice' });
  });

  it('parses the new requests and counts offers against the game-creation limit', () => {
    expect(parseRequest({ action: 'rematch', gameId: 'g1' })).toEqual({ action: 'rematch', gameId: 'g1' });
    expect(parseRequest({ action: 'accept', gameId: 'g1' })).toEqual({ action: 'accept', gameId: 'g1' });
    expect(parseRequest({ action: 'accept' })).toBeNull();
    expect(bucketsFor({ action: 'rematch', gameId: 'g1' })).toEqual(['request', 'create']);
  });
});
