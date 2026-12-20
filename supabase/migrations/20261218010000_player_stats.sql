-- Per-player stats beyond the rating, starting with ranked win streaks.
--
-- * One row per player who has finished a rated match (a missing row means
--   all zeros). Written only by rate_match, inside the same transaction that
--   rates the match; readable by everyone, like profiles and rating_history.
-- * current_streak counts ranked matches won in a row; a drawn or lost match
--   resets it to 0. best_streak is the longest streak ever reached.
-- * The Leaderboards tab reads the streaks (playerStats and topStreaks in src/online/backend.ts). The
--   cosmetic rewards work adds its own columns (peak rating, bot wins, feats)
--   to this same table in a later migration.
--
-- rate_match is redefined below; it is the version from
-- 20261217000000_rating_overhaul.sql plus the stats update at the end.

-- ---------------------------------------------------------------- table

create table public.player_stats (
  player_id      uuid primary key references public.profiles (id) on delete cascade,
  current_streak integer not null default 0 check (current_streak >= 0),
  best_streak    integer not null default 0 check (best_streak >= 0),
  updated_at     timestamptz not null default now()
);

comment on table public.player_stats is 'Per-player stats (ranked win streaks). Written only by rate_match; readable by everyone.';

alter table public.player_stats enable row level security;

create policy "Player stats are public" on public.player_stats
  for select to anon, authenticated using (true);

revoke insert, update, delete on public.player_stats from anon, authenticated;

-- ---------------------------------------------------------------- recording

-- Records one rated match result for p_player: p_won extends their streak,
-- anything else (a draw or a loss) ends it.
create function public.record_match_result(p_player uuid, p_won boolean) returns void
language sql security definer set search_path = '' as $$
  insert into public.player_stats as s (player_id, current_streak, best_streak, updated_at)
  values (p_player, p_won::int, p_won::int, now())
  on conflict (player_id) do update
     set current_streak = case when p_won then s.current_streak + 1 else 0 end,
         best_streak    = greatest(s.best_streak, case when p_won then s.current_streak + 1 else 0 end),
         updated_at     = now();
$$;

revoke execute on function public.record_match_result(uuid, boolean) from public, anon, authenticated;

-- Same as in 20261217000000_rating_overhaul.sql, plus the streak update.
create or replace function public.rate_match(p_match uuid, p_score double precision) returns jsonb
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

  perform public.record_match_result(a, p_score > 0.5);
  perform public.record_match_result(b, p_score < 0.5);
  return jsonb_build_array(da, db);
end;
$$;

-- ---------------------------------------------------------------- backfill

-- Replays every match rated so far, oldest first, so streaks earned before
-- this migration count. A match's winner is in matches.result ('a' or 'b').
do $$
declare
  r record;
begin
  for r in
    select h.player, (m.result ->> 'winner') = case when h.player = m.player_a then 'a' else 'b' end as won
      from public.rating_history h
      join public.matches m on m.id = h.match_id
     order by h.created_at, h.id
  loop
    perform public.record_match_result(r.player, coalesce(r.won, false));
  end loop;
end;
$$;
