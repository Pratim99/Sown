-- Turn clock for online games: each player has 5 minutes per turn (place and
-- sow). turn_started_at records when the current player's turn began; the
-- game server function refuses a late move and ends the game as a loss on
-- time ("timeout"), and either player may ask it to end a game whose clock
-- has run out. The limit itself lives in src/shared/turnClock.ts (TURN_SECONDS).

-- Games already under way get a fresh 5 minutes from the moment this runs.
alter table public.games add column turn_started_at timestamptz not null default now();

comment on column public.games.turn_started_at is 'When the current player''s turn began; their turn clock runs from here.';

-- Same as in 20261215160000_private_invite_codes.sql, except that a sow (the
-- end of a turn) restarts the turn clock.
create or replace function public.commit_game_update(
  p_game     uuid,
  p_expected integer,
  p_move     jsonb,
  p_to_move  smallint,
  p_result   jsonb
) returns public.games
language plpgsql security definer set search_path = '' as $$
declare
  g      public.games;
  rd     integer;
  rl     integer;
  score  double precision;
  delta  integer;
  deltas jsonb;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'active' or g.move_count <> p_expected then
    return null;
  end if;

  -- A deleted account leaves its seat empty; such a game ends unrated.
  if p_result is not null and g.dark is not null and g.light is not null then
    -- Lock both profiles in a fixed order so two games ending at once cannot deadlock.
    perform 1 from public.profiles where id in (g.dark, g.light) order by id for update;
    select rating into rd from public.profiles where id = g.dark;
    select rating into rl from public.profiles where id = g.light;

    score := case (p_result ->> 'winner') when '0' then 1.0 when '1' then 0.0 else 0.5 end;
    delta := round(32 * (score - public.elo_expected(rd, rl)));
    deltas := jsonb_build_array(delta, -delta);

    update public.profiles
       set rating = rating + delta, games_played = games_played + 1,
           wins = wins + (score = 1)::int, losses = losses + (score = 0)::int, draws = draws + (score = 0.5)::int
     where id = g.dark;
    update public.profiles
       set rating = rating - delta, games_played = games_played + 1,
           wins = wins + (score = 0)::int, losses = losses + (score = 1)::int, draws = draws + (score = 0.5)::int
     where id = g.light;
  end if;

  update public.games
     set moves        = case when p_move is null then moves else moves || jsonb_build_array(p_move) end,
         move_count   = case when p_move is null then move_count else move_count + 1 end,
         to_move      = p_to_move,
         -- A sow completes a turn and starts the next player's clock.
         turn_started_at = case when p_move ->> 'kind' = 'sow' then now() else turn_started_at end,
         status       = case when p_result is null then status else 'finished' end,
         result       = p_result,
         rating_delta = deltas,
         updated_at   = now()
   where id = p_game
  returning * into g;
  return g;
end;
$$;

revoke execute on function public.commit_game_update(uuid, integer, jsonb, smallint, jsonb) from public, anon, authenticated;
