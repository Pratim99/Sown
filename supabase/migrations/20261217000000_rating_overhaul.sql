-- Ratings that settle faster for new players, steadier for established
-- ones, credit the margin of a match, never go below 100, and keep a history.
-- The rules and their reasons are in src/shared/rating.ts; this file applies
-- them atomically when a ranked match ends.
--
-- * K-factor per player: 40 for their first 10 rated matches (provisional),
--   20 after that (rating_k below; PROVISIONAL_K, ESTABLISHED_K and
--   PROVISIONAL_MATCHES in rating.ts).
-- * The match score is player A's share of the match points (3–0 = 1.0,
--   3–2 = 0.6), or 1.0 / 0.0 for a match conceded or abandoned. The game
--   server works it out (matchScore in rating.ts) and passes it as
--   p_match.score to commit_game_change.
-- * Ratings never fall below 100 (RATING_FLOOR).
-- * Every rating change is recorded in rating_history, one row per player
--   per rated match, so a profile can show how a rating moved.
--
-- rate_match replaces rate_pair (20261215180000_ranked_matches.sql), which
-- nothing calls any more. rate_pair stays defined because the grants file of
-- that migration names it, and grants files are re-applied on their own.

-- ---------------------------------------------------------------- history

create table public.rating_history (
  id            bigint generated always as identity primary key,
  player        uuid not null references public.profiles (id) on delete cascade,
  match_id      uuid not null references public.matches (id) on delete cascade,
  -- Null if the opponent's account was deleted later.
  opponent      uuid references public.profiles (id) on delete set null,
  rating_before integer not null,
  rating_after  integer not null,
  created_at    timestamptz not null default now(),
  unique (player, match_id)
);

comment on table public.rating_history is 'One row per player per rated match. Written only by rate_match; readable by everyone.';

create index rating_history_player_idx on public.rating_history (player, created_at desc);

alter table public.rating_history enable row level security;

create policy "Rating history is public" on public.rating_history
  for select to anon, authenticated using (true);

revoke insert, update, delete on public.rating_history from anon, authenticated;

-- ---------------------------------------------------------------- rating

-- The K-factor of a player with p_matches rated matches behind them.
create function public.rating_k(p_matches integer) returns integer
language sql immutable set search_path = '' as $$
  select case when p_matches < 10 then 40 else 20 end;
$$;

-- Rates finished match p_match once, where player A scored p_score (0 to 1),
-- and updates both players' records. Returns [A delta, B delta], or NULL if
-- either account was deleted (such a match is unrated).
create function public.rate_match(p_match uuid, p_score double precision) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a        uuid;
  b        uuid;
  ra       integer;
  rb       integer;
  na       integer;
  nb       integer;
  expected double precision;
  da       integer;
  db       integer;
begin
  if p_score is null or p_score < 0 or p_score > 1 then
    raise exception 'match score % is not between 0 and 1', p_score;
  end if;
  select player_a, player_b into a, b from public.matches where id = p_match;
  if a is null or b is null then
    return null;
  end if;

  -- Lock both profiles in a fixed order so two results at once cannot deadlock.
  perform 1 from public.profiles where id in (a, b) order by id for update;
  select rating, games_played into ra, na from public.profiles where id = a;
  select rating, games_played into rb, nb from public.profiles where id = b;

  -- floor(x + 0.5) rounds halves up, like Math.round in rating.ts.
  expected := public.elo_expected(ra, rb);
  da := greatest(100, ra + floor(public.rating_k(na) * (p_score - expected) + 0.5)::integer) - ra;
  db := greatest(100, rb + floor(public.rating_k(nb) * ((1 - p_score) - (1 - expected)) + 0.5)::integer) - rb;

  update public.profiles
     set rating = rating + da, games_played = games_played + 1,
         wins = wins + (p_score > 0.5)::int, losses = losses + (p_score < 0.5)::int, draws = draws + (p_score = 0.5)::int
   where id = a;
  update public.profiles
     set rating = rating + db, games_played = games_played + 1,
         wins = wins + (p_score < 0.5)::int, losses = losses + (p_score > 0.5)::int, draws = draws + (p_score = 0.5)::int
   where id = b;

  insert into public.rating_history (player, match_id, opponent, rating_before, rating_after)
  values (a, p_match, b, ra, ra + da), (b, p_match, a, rb, rb + db);
  return jsonb_build_array(da, db);
end;
$$;

revoke execute on function public.rate_match(uuid, double precision) from public, anon, authenticated;

-- ---------------------------------------------------------------- moves and results

-- Same as in 20261215180000_ranked_matches.sql, except that a decided match
-- is rated by rate_match with p_match.score. A game server function deployed
-- before this migration sends no score; the winner then scores 1.0.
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
