/**
 * HTTP layer of the `game` server function: CORS, sign-in check, request
 * parsing, per-account rate limits and error mapping. Turns a web Request into a call on the game
 * service and its result into a JSON Response. Runtime-neutral (standard
 * Request/Response only), so it runs in Deno on Supabase and in Vitest.
 */
import { parseMove, type GameErrorCode, type GameRequest, type GameResponse } from '../../src/online/protocol';
import { RATE_LIMITS, checkRateLimits, type RateBucket, type RateLimiter } from './rateLimit';
import { ServiceError, cancelGame, createGame, joinGame, playMove, resign, secureRandom, type GameStore } from './service';
import { claimTimeout } from './timeout';
import { claimAbandon, reportActivity } from './abandon';
import { seek, unseek, type QueueStore } from './matchmaking';
import { acceptRematch, offerRematch } from './rematch';

/** What the handler needs from its environment. */
export interface HandlerDeps {
  store: GameStore;
  /** The matchmaking queue. */
  queue: QueueStore;
  /** Returns the account id for a bearer token, or null if it is not a valid signed-in session. */
  authenticate(token: string): Promise<string | null>;
  /** Counts each signed-in account's requests and refuses bursts. */
  rateLimiter: RateLimiter;
}

/** HTTP status for each error code. */
const STATUS: Record<GameErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  illegal_move: 422,
  rate_limited: 429,
  server_error: 500,
};

/**
 * CORS headers. The function is called from the game's web page on another
 * origin; access is controlled by the bearer token, not by origin.
 */
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

/** Largest request body accepted, in bytes; real requests are under 200. */
const MAX_BODY_BYTES = 2048;

/** What the player is told when a bucket's limit is reached. */
const LIMIT_MESSAGES: Record<RateBucket, string> = {
  request: 'Too many requests. Please wait a minute and try again.',
  create: 'You have started a lot of games recently. Please wait a few minutes.',
  join: 'Too many join attempts. Please wait a few minutes.',
  seek: 'Too many matchmaking requests. Please wait a minute and try again.',
};

/** Builds a JSON response with CORS headers (plus any `extra` headers). */
function json(body: GameResponse, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', ...extra } });
}

/** Builds an error response. */
function fail(code: GameErrorCode, message: string, extra?: Record<string, string>): Response {
  return json({ error: { code, message } }, STATUS[code], extra);
}

/** Logs an unexpected failure and returns a generic server error. */
function crash(err: unknown): Response {
  console.error('game function failed', err);
  return fail('server_error', 'Something went wrong on the server.');
}

/** True if `v` is a non-empty string of reasonable length (ids, codes). */
function isId(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 64;
}

/** Validates the JSON body into a GameRequest, or returns null if it is malformed. */
export function parseRequest(body: unknown): GameRequest | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  switch (b.action) {
    case 'create': {
      if (b.side !== 0 && b.side !== 1) return null;
      if (b.mode === undefined) return { action: 'create', side: b.side };
      return b.mode === 'casual' || b.mode === 'ranked' ? { action: 'create', side: b.side, mode: b.mode } : null;
    }
    case 'join':
      return isId(b.code) ? { action: 'join', code: b.code } : null;
    case 'move': {
      const move = parseMove(b.move);
      const seq = b.seq;
      if (!isId(b.gameId) || !move || typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) return null;
      return { action: 'move', gameId: b.gameId, seq, move };
    }
    case 'resign':
      if (!isId(b.gameId) || (b.match !== undefined && typeof b.match !== 'boolean')) return null;
      return b.match ? { action: 'resign', gameId: b.gameId, match: true } : { action: 'resign', gameId: b.gameId };
    case 'cancel':
    case 'rematch':
    case 'accept':
    case 'timeout':
    case 'active':
    case 'abandon':
      return isId(b.gameId) ? { action: b.action, gameId: b.gameId } : null;
    case 'seek':
      return b.mode === 'casual' || b.mode === 'ranked' ? { action: 'seek', mode: b.mode } : null;
    case 'unseek':
      return { action: 'unseek' };
    default:
      return null;
  }
}

/** Runs a validated game request for `userId` against the service; returns the updated game. */
function dispatchGame(store: GameStore, userId: string, req: Exclude<GameRequest, { action: 'seek' | 'unseek' }>) {
  switch (req.action) {
    case 'create': return createGame(store, userId, req.side, secureRandom, req.mode);
    case 'join': return joinGame(store, userId, req.code);
    case 'move': return playMove(store, userId, req.gameId, req.seq, req.move);
    case 'resign': return resign(store, userId, req.gameId, req.match ?? false);
    case 'cancel': return cancelGame(store, userId, req.gameId);
    case 'timeout': return claimTimeout(store, userId, req.gameId);
    case 'active': return reportActivity(store, userId, req.gameId);
    case 'abandon': return claimAbandon(store, userId, req.gameId);
    case 'rematch': return offerRematch(store, userId, req.gameId);
    case 'accept': return acceptRematch(store, userId, req.gameId);
  }
}

/** Runs a validated request for `userId` and returns the reply body: a game, or a matchmaking status. */
async function dispatch(deps: HandlerDeps, userId: string, req: GameRequest): Promise<GameResponse> {
  if (req.action === 'seek') return seek(deps.store, deps.queue, userId, req.mode);
  if (req.action === 'unseek') return unseek(deps.store, deps.queue, userId);
  return { game: await dispatchGame(deps.store, userId, req) };
}

/** Handles one HTTP request to the game function. */
export async function handleRequest(request: Request, deps: HandlerDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return fail('bad_request', 'Use POST.');

  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const userId = token ? await deps.authenticate(token) : null;
  if (!userId) return fail('unauthorized', 'Please sign in to play online.');

  const text = await request.text();
  let req: GameRequest | null = null;
  let problem: string | null = null;
  if (text.length > MAX_BODY_BYTES) problem = 'Request too large.';
  else {
    try {
      req = parseRequest(JSON.parse(text));
      if (!req) problem = 'Malformed request.';
    } catch {
      problem = 'Request body must be JSON.';
    }
  }

  // Bad requests count too, so a script cannot flood the server with them.
  try {
    const over = await checkRateLimits(deps.rateLimiter, userId, req);
    // Retry-After is an upper bound: the current window ends at most this many seconds from now.
    if (over) return fail('rate_limited', LIMIT_MESSAGES[over], { 'Retry-After': String(RATE_LIMITS[over].windowSeconds) });
  } catch (err) {
    return crash(err);
  }
  if (!req) return fail('bad_request', problem ?? 'Malformed request.');

  try {
    return json(await dispatch(deps, userId, req));
  } catch (err) {
    if (err instanceof ServiceError) return fail(err.code, err.message);
    return crash(err);
  }
}
