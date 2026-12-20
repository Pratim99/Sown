-- A break between the games of a ranked match. The next game is still
-- created, already active, the moment a game ends, but its first player's
-- clock (Dark's) starts BETWEEN_GAMES_MS (src/shared/match.ts, 30 s) later,
-- or at their first move if that comes sooner. Until then the clock shows
-- the full bank and the leave rule (src/shared/presence.ts) does not count
-- them idle, since both measure from turn_started_at.
--
-- * The game server function passes the break as p_match.next.start_delay_ms;
--   the next game's turn_started_at is set that far in the future. An older
--   function without it starts the clock at once, as before.
-- * Any move made while turn_started_at is still in the future first moves
--   it to now(), so time is charged from the first move.
--
-- Same as in 20261217000000_rating_overhaul.sql otherwise. Signature and
-- grants are unchanged.
create or replace function public.commit_game_change(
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

  -- A move during the break between games starts the mover's clock now.
  if p_move is not null and g.turn_started_at > now() then
    g.turn_started_at := now();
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
              m.id, g.match_game + 1,
              now() + make_interval(secs => coalesce((p_match -> 'next' ->> 'start_delay_ms')::double precision, 0) / 1000))
      returning id into nxt;
    end if;

    -- A decided match is rated once; rate_match leaves a match with a deleted account unrated.
    if jsonb_typeof(p_match -> 'result') = 'object' then
      score := coalesce((p_match ->> 'score')::double precision,
                        case (p_match -> 'result' ->> 'winner') when 'a' then 1.0 when 'b' then 0.0 else 0.5 end);
      deltas := public.rate_match(m.id, score);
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
         turn_started_at = case when p_move ->> 'kind' = 'sow' then now() else g.turn_started_at end,
         status          = case when p_result is null then status else 'finished' end,
         result          = p_result,
         next_game       = nxt,
         updated_at      = now()
   where id = p_game
  returning * into g;
  return g;
end;
$$;
