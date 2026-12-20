-- Ranked matches (best of 5) and chess clocks for every online game.
--
-- * A game is either 'casual' (one unrated game) or 'ranked' (one game of a
--   best-of-5 match). Only ranked matches change ratings, once per match.
-- * A ranked match starts when the second player joins its first game
--   (start_game below). When a ranked game ends and the match is not yet
--   decided, the next game is created in the same transaction, already
--   active, with colours swapped (commit_game_update below).
-- * Every game has a chess clock with an increment, replacing the 5-minute
--   limit per turn: clock_ms is each player's remaining thinking time for the
--   game, [dark, light] in milliseconds, as of turn_started_at. When a sow
--   ends a turn, the time the mover used is taken off their clock and
--   increment_ms is added. Casual games start at 15 minutes + 10 seconds,
--   ranked games at 10 minutes + 5 seconds (TIME_CONTROLS in
--   src/shared/turnClock.ts; the server sets both columns on every new game).
--   The game server function refuses a move once a clock is empty and ends
--   the game on time.
-- * What happens to the match (points, next game, final result) is decided by
--   the game server function in TypeScript (server/game/match.ts) and passed
--   in as p_match to commit_game_change; this file only applies it atomically.

-- ---------------------------------------------------------------- matches

create table public.matches (
  id            uuid primary key default gen_random_uuid(),
  status        text not null default 'active' check (status in ('active', 'finished')),
  -- Player A created the match, player B joined it. Colours swap every game.
  player_a      uuid references public.profiles (id) on delete set null,
  player_b      uuid references public.profiles (id) on delete set null,
  -- The colour player A plays in game 1 (0 = Dark, 1 = Light).
  a_first_side  smallint not null check (a_first_side in (0, 1)),
  games_played  smallint not null default 0 check (games_played between 0 and 5),
  -- Half-points of [A, B]: a game win is 2, a drawn game 1 each.
  points        jsonb not null default '[0, 0]'::jsonb check (jsonb_typeof(points) = 'array'),
  -- The game being played now (or the last one, once the match is over).
  current_game  uuid,
  -- {"winner": "a" | "b" | null}
  result        jsonb,
  -- Rating change applied when the match ended: [A, B].
  rating_delta  jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.matches is 'Ranked best-of-5 matches. Written only by the game Edge Function; readable by everyone.';

create index matches_player_a_idx on public.matches (player_a, updated_at desc);
create index matches_player_b_idx on public.matches (player_b, updated_at desc);

alter table public.matches enable row level security;

create policy "Matches are public" on public.matches
  for select to anon, authenticated using (true);

revoke insert, update, delete on public.matches from anon, authenticated;

-- ---------------------------------------------------------------- games

alter table public.games
  add column mode       text not null default 'casual' check (mode in ('casual', 'ranked')),
  -- Games already under way get the casual clock, full, from the moment this runs.
  add column clock_ms     jsonb not null default '[900000, 900000]'::jsonb
    check (jsonb_typeof(clock_ms) = 'array' and jsonb_array_length(clock_ms) = 2),
  add column increment_ms integer not null default 10000 check (increment_ms >= 0),
  add column match_id   uuid references public.matches (id) on delete cascade,
  add column match_game smallint check (match_game between 1 and 5),
  add column next_game  uuid references public.games (id) on delete set null;

-- Later games of a match are created by the server and need no invite code.
alter table public.games alter column code drop not null;

alter table public.matches
  add constraint matches_current_game_fkey foreign key (current_game) references public.games (id) on delete set null;

create index games_match_idx on public.games (match_id, match_game);

comment on column public.games.mode is 'casual: one unrated game. ranked: one game of a best-of-5 match.';
comment on column public.games.clock_ms is 'Each player''s remaining thinking time for this game, [dark, light] in ms, as of turn_started_at.';
comment on column public.games.increment_ms is 'Time added to a player''s clock after each of their turns, in ms.';
comment on column public.games.next_game is 'Ranked only: the match''s next game, created when this one ended.';

-- ---------------------------------------------------------------- ratings

-- Applies one rated result between players x and y (score = x's score: 1, 0.5
-- or 0) with Elo, K = 32, and updates both records. Returns [x delta, y delta].
create function public.rate_pair(p_x uuid, p_y uuid, p_score double precision) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  rx    integer;
  ry    integer;
  delta integer;
begin
  -- Lock both profiles in a fixed order so two results at once cannot deadlock.
  perform 1 from public.profiles where id in (p_x, p_y) order by id for update;
  select rating into rx from public.profiles where id = p_x;
  select rating into ry from public.profiles where id = p_y;
  delta := round(32 * (p_score - public.elo_expected(rx, ry)));

  update public.profiles
     set rating = rating + delta, games_played = games_played + 1,
         wins = wins + (p_score = 1)::int, losses = losses + (p_score = 0)::int, draws = draws + (p_score = 0.5)::int
   where id = p_x;
  update public.profiles
     set rating = rating - delta, games_played = games_played + 1,
         wins = wins + (p_score = 0)::int, losses = losses + (p_score = 1)::int, draws = draws + (p_score = 0.5)::int
   where id = p_y;
  return jsonb_build_array(delta, -delta);
end;
$$;

revoke execute on function public.rate_pair(uuid, uuid, double precision) from public, anon, authenticated;

-- ---------------------------------------------------------------- joining

-- Seats p_user in the open p_seat ('dark' or 'light') of waiting game p_game
-- and starts it and its clock. Only one joiner can win the race: returns NULL
-- if the game is no longer waiting or the seat is taken. Joining a ranked
-- game also starts its match, with the game's creator as player A.
create function public.start_game(p_game uuid, p_seat text, p_user uuid) returns public.games
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  m uuid;
begin
  if p_seat not in ('dark', 'light') then
    raise exception 'unknown seat %', p_seat;
  end if;
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'waiting'
     or (case when p_seat = 'dark' then g.dark else g.light end) is not null then
    return null;
  end if;

  -- The creator already sits in the other seat, so their colour in game 1 is known.
  if g.mode = 'ranked' then
    insert into public.matches (player_a, player_b, a_first_side, current_game)
    values (g.created_by, p_user, case when g.dark = g.created_by then 0 else 1 end, g.id)
    returning id into m;
  end if;

  -- One update, so the live broadcast of the started game already names its match.
  update public.games
     set dark            = case when p_seat = 'dark' then p_user else dark end,
         light           = case when p_seat = 'light' then p_user else light end,
         status          = 'active',
         turn_started_at = now(),
         match_id        = m,
         match_game      = case when m is null then null else 1 end,
         updated_at      = now()
   where id = p_game
  returning * into g;
  return g;
end;
$$;

revoke execute on function public.start_game(uuid, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- moves and results

-- Appends one half-move (or nothing, for a resignation or timeout) to a game,
-- atomically.
--
-- p_expected is the move_count the caller saw; if another write got there
-- first, or the game is not active, nothing changes and NULL is returned so
-- the caller can report a conflict. A sow ends a turn: the time the mover
-- used is taken off their clock, the increment is added, and the next
-- player's clock starts.
--
-- p_result ends the game. Casual games are unrated. A ranked game needs
-- p_match, the match update worked out by server/game/match.ts:
--   {"points": [a, b], "games_played": n,
--    "result": {"winner": "a" | "b" | null} | null,
--    "next": {"dark": uuid, "light": uuid, "clock_ms": [ms, ms], "increment_ms": ms} | null}
-- "next" creates the following game (already active); "result" ends the
-- match and rates it once, for both players.
--
-- This replaces commit_game_update (20261215170000_turn_clock.sql), which
-- now forwards here; see the end of this file.
create function public.commit_game_change(
  p_game     uuid,
  p_expected integer,
  p_move     jsonb,
  p_to_move  smallint,
  p_result   jsonb,
  p_match    jsonb
) returns public.games
language plpgsql security definer set search_path = '' as $$
declare
  g      public.games;
  m      public.matches;
  nxt    uuid;
  clock  jsonb;
  spent  bigint;
  score  double precision;
  deltas jsonb;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'active' or g.move_count <> p_expected then
    return null;
  end if;

  -- The mover's sow ends their turn: charge the time it took, then add the increment.
  clock := g.clock_ms;
  if p_move ->> 'kind' = 'sow' then
    spent := floor(extract(epoch from (now() - g.turn_started_at)) * 1000);
    clock := jsonb_set(clock, array[g.to_move::text],
                       to_jsonb(greatest(0, (clock ->> g.to_move)::bigint - spent) + g.increment_ms));
  end if;

  if p_result is not null and g.mode = 'ranked' then
    if g.match_id is null or p_match is null then
      raise exception 'ranked game % ended without a match update', p_game;
    end if;
    select * into m from public.matches where id = g.match_id for update;

    if jsonb_typeof(p_match -> 'next') = 'object' then
      insert into public.games (mode, status, dark, light, created_by, clock_ms, increment_ms, match_id, match_game, turn_started_at)
      values ('ranked', 'active',
              (p_match -> 'next' ->> 'dark')::uuid, (p_match -> 'next' ->> 'light')::uuid, g.created_by,
              p_match -> 'next' -> 'clock_ms', (p_match -> 'next' ->> 'increment_ms')::integer,
              m.id, g.match_game + 1, now())
      returning id into nxt;
    end if;

    -- A deleted account leaves its seat empty; such a match ends unrated.
    if jsonb_typeof(p_match -> 'result') = 'object' and m.player_a is not null and m.player_b is not null then
      score := case (p_match -> 'result' ->> 'winner') when 'a' then 1.0 when 'b' then 0.0 else 0.5 end;
      deltas := public.rate_pair(m.player_a, m.player_b, score);
    end if;

    update public.matches
       set games_played = (p_match ->> 'games_played')::smallint,
           points       = p_match -> 'points',
           status       = case when jsonb_typeof(p_match -> 'result') = 'object' then 'finished' else 'active' end,
           result       = case when jsonb_typeof(p_match -> 'result') = 'object' then p_match -> 'result' end,
           rating_delta = deltas,
           current_game = coalesce(nxt, g.id),
           updated_at   = now()
     where id = m.id;
  end if;

  update public.games
     set moves           = case when p_move is null then moves else moves || jsonb_build_array(p_move) end,
         move_count      = case when p_move is null then move_count else move_count + 1 end,
         to_move         = p_to_move,
         clock_ms        = clock,
         -- A sow completes a turn and starts the next player's clock.
         turn_started_at = case when p_move ->> 'kind' = 'sow' then now() else turn_started_at end,
         status          = case when p_result is null then status else 'finished' end,
         result          = p_result,
         next_game       = nxt,
         updated_at      = now()
   where id = p_game
  returning * into g;
  return g;
end;
$$;

revoke execute on function public.commit_game_change(uuid, integer, jsonb, smallint, jsonb, jsonb) from public, anon, authenticated;

-- The previous entry point stays, forwarding to commit_game_change without a
-- match update, so a game server function deployed before this migration
-- keeps working for casual games until the new one is deployed (ranked games
-- need the new one). Its signature and grants are unchanged.
create or replace function public.commit_game_update(
  p_game     uuid,
  p_expected integer,
  p_move     jsonb,
  p_to_move  smallint,
  p_result   jsonb
) returns public.games
language sql security definer set search_path = '' as $$
  select public.commit_game_change(p_game, p_expected, p_move, p_to_move, p_result, null);
$$;

revoke execute on function public.commit_game_update(uuid, integer, jsonb, smallint, jsonb) from public, anon, authenticated;
