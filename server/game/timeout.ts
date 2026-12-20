/**
 * Ending an online game on time: once the player to move has used up their
 * clock (see src/shared/turnClock.ts), either seated player may ask the
 * server to end the game as a loss on time for that player. playMove in
 * service.ts also refuses a late move the same way.
 */
import { opponent } from '../../src/core';
import { sideOf, type OnlineGame } from '../../src/shared/protocol';
import { turnTimedOut } from '../../src/shared/turnClock';
import { ServiceError, endGame, mustGet, type Clock, type GameStore } from './service';

/**
 * Ends an active game as a loss for the player to move once their clock
 * (plus the grace period) has run out. In a ranked match the match goes on
 * to its next game, as after any other loss. Either seated player may ask: the
 * waiting player's browser asks when the countdown ends, and so does the
 * mover's, so the game ends even if the other player has left.
 */
export async function claimTimeout(store: GameStore, userId: string, gameId: string, now: Clock = Date.now): Promise<OnlineGame> {
  const game = await mustGet(store, gameId);
  if (sideOf(game, userId) === null) throw new ServiceError('forbidden', 'You are not playing in this game.');
  if (game.status !== 'active') throw new ServiceError('conflict', `The game is ${game.status}.`);
  if (!turnTimedOut(game, now())) throw new ServiceError('conflict', 'The clock has not run out yet.');
  const saved = await endGame(store, game, null, game.to_move, { winner: opponent(game.to_move), reason: 'timeout' });
  if (!saved) throw new ServiceError('conflict', 'The game changed; it will refresh.');
  return saved;
}
