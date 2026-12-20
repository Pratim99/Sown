/**
 * Rematches: after a casual game, or after the last game of a ranked match,
 * either player may offer to play again, same mode, with colours swapped.
 *
 * An offer is a waiting game with no invite code that only the other player
 * (`invited`) may join. The finished game points at it (`rematch_game`), so
 * the opponent's screen, which is still showing that game, learns of the
 * offer from its live update. The invited player accepts (which starts the
 * game, and a new match if ranked) or declines (cancel, as for any waiting
 * game); the player who offered may withdraw it the same way. If both
 * players ask for a rematch at once, the second request accepts the first.
 */
import { sideOf, type OnlineGame } from '../../src/shared/protocol';
import { TIME_CONTROLS } from '../../src/shared/turnClock';
import { ServiceError, mustGet, type GameStore } from './service';

/**
 * Offers a rematch of finished game `gameId` to the caller's opponent, or
 * accepts the opponent's offer if they made one first. Returns the rematch:
 * still waiting after an offer, active after an accept.
 */
export async function offerRematch(store: GameStore, userId: string, gameId: string): Promise<OnlineGame> {
  const game = await mustGet(store, gameId);
  const side = sideOf(game, userId);
  if (side === null) throw new ServiceError('forbidden', 'You did not play in this game.');
  if (game.status !== 'finished') throw new ServiceError('conflict', 'A rematch can be offered once the game is over.');
  if (game.next_game) throw new ServiceError('conflict', 'This match is still going on: play its next game.');
  const opponent = side === 0 ? game.light : game.dark;
  if (!opponent) throw new ServiceError('conflict', 'Your opponent no longer has an account.');

  // Colours swap: the caller takes the other side.
  const { baseMs, incrementMs } = TIME_CONTROLS[game.mode];
  const rematch = await store.offerRematch(game.id, {
    created_by: userId,
    invited: opponent,
    dark: side === 0 ? null : userId,
    light: side === 0 ? userId : null,
    mode: game.mode,
    clock_ms: [baseMs, baseMs],
    increment_ms: incrementMs,
  });
  if (rematch.created_by === userId) return rematch;
  // The opponent offered first: asking for a rematch accepts theirs.
  if (rematch.status === 'waiting') return acceptRematch(store, userId, rematch.id);
  if (rematch.status === 'active') return rematch;
  throw new ServiceError('conflict', 'The rematch was withdrawn or declined.');
}

/** Accepts rematch offer `gameId`, made to the caller, and starts it. */
export async function acceptRematch(store: GameStore, userId: string, gameId: string): Promise<OnlineGame> {
  const game = await mustGet(store, gameId);
  if (game.invited !== userId) throw new ServiceError('forbidden', 'That rematch was not offered to you.');
  if (game.status === 'active') return game;
  if (game.status !== 'waiting') throw new ServiceError('conflict', 'The rematch was withdrawn.');
  const started = await store.seatPlayer(game.id, game.dark === null ? 'dark' : 'light', userId);
  if (!started) throw new ServiceError('conflict', 'The rematch was withdrawn.');
  return started;
}
