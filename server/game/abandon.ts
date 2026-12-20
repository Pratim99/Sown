/**
 * Players who leave a game (see src/shared/presence.ts): a seated player's
 * browser reports activity while they use the page, and the opponent of a
 * player who has been idle for 2 minutes in their own turn may end the game.
 * A casual game is then lost by the player who left. In a ranked match the
 * player who left forfeits the whole match, so the rating goes to the player
 * who stayed (the same as conceding the match).
 */
import { opponent } from '../../src/core';
import { hasLeft } from '../../src/shared/presence';
import { sideOf, type OnlineGame } from '../../src/shared/protocol';
import { ServiceError, endGame, mustGet, type Clock, type GameStore } from './service';

/** Records that `userId`, seated in active game `gameId`, is using the page. Returns the game. */
export async function reportActivity(store: GameStore, userId: string, gameId: string): Promise<OnlineGame> {
  const game = await mustGet(store, gameId);
  if (sideOf(game, userId) === null) throw new ServiceError('forbidden', 'You are not playing in this game.');
  if (game.status !== 'active') throw new ServiceError('conflict', `The game is ${game.status}.`);
  await store.touchActivity(gameId, userId);
  return game;
}

/**
 * Ends active game `gameId` in favour of `userId` because their opponent,
 * the player to move, has left: no activity for 2 minutes in their turn.
 * Refused while that player is still around or when it is the caller's own turn.
 */
export async function claimAbandon(store: GameStore, userId: string, gameId: string, now: Clock = Date.now): Promise<OnlineGame> {
  const game = await mustGet(store, gameId);
  const side = sideOf(game, userId);
  if (side === null) throw new ServiceError('forbidden', 'You are not playing in this game.');
  if (game.status !== 'active') throw new ServiceError('conflict', `The game is ${game.status}.`);
  if (game.to_move === side) throw new ServiceError('conflict', 'It is your turn.');
  const mover = game.to_move === 0 ? game.dark : game.light;
  const activeAt = mover ? await store.getActivity(gameId, mover) : null;
  if (!hasLeft(game, activeAt, now())) throw new ServiceError('conflict', 'Your opponent is still in the game.');
  // In a ranked match the player who left concedes the match (endGame ignores this for casual games).
  const saved = await endGame(store, game, null, game.to_move, { winner: opponent(game.to_move), reason: 'abandon' }, game.to_move);
  if (!saved) throw new ServiceError('conflict', 'The game changed; it will refresh.');
  return saved;
}
