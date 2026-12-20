-- Cosmetic rewards: flairs and titles earned by playing and winning.
--
-- Design notes
-- * Cosmetics never change play. Nothing here is read by the game server's
--   rules, clocks or ratings.
-- * No randomness: every item unlocks at a fixed milestone on one counter of
--   public.player_stats (cosmetic_items below). The item list and its
--   milestones are defined in src/cosmetics/catalog.ts; the rows here must
--   match it (tests/cosmetics.test.ts checks). New items need a new
--   migration that inserts their rows.
-- * Online and ranked counters are kept by triggers on games and matches, so
--   they cannot be faked. Games against the computer run in the browser and
--   are reported by the browser (record_bot_game), so they can be faked;
--   only modest items are tied to them, and reports are rate-limited.
-- * Browsers read stats, items and unlocks, but change them only through the
--   functions below: report a bot game, bring over progress made as a guest
--   (once), equip an owned item, and mark new unlocks as seen.
-- * player_stats itself comes from 20261218010000_player_stats.sql (win
--   streaks for the leaderboard); this file adds the reward counters to it.

-- ---------------------------------------------------------------- counters

alter table public.player_stats
  add column bot_games          integer not null default 0,
  add column bot_wins_easy      integer not null default 0,
  add column bot_wins_medium    integer not null default 0,
  add column bot_wins_hard      integer not null default 0,
  -- Finished online games (casual or ranked) with at least MIN_COUNTED_MOVES half-moves.
  add column online_games       integer not null default 0,
  add column online_wins        integer not null default 0,
  -- Rated ranked matches.
  add column ranked_matches     integer not null default 0,
  add column ranked_match_wins  integer not null default 0,
  -- Highest rating ever held (ratings start at 1200).
  add column peak_rating        integer not null default 1200,
  -- When the browser last reported a bot game (for the rate limit).
  add column last_bot_game_at   timestamptz,
  -- True once guest progress has been brought over (allowed once per account).
  add column guest_merged       boolean not null default false;

-- Every finished game, against the computer or online.
alter table public.player_stats
  add column games_total integer generated always as (bot_games + online_games) stored;

-- ---------------------------------------------------------------- items

create table public.cosmetic_items (
  id        text primary key,
  kind      text not null check (kind in ('flair', 'title', 'board', 'beads', 'charm')),
  -- The player_stats column the milestone is measured on.
  stat      text not null check (stat in ('games_total', 'bot_wins_easy', 'bot_wins_medium', 'bot_wins_hard',
                                          'online_wins', 'ranked_match_wins', 'peak_rating')),
  threshold integer not null check (threshold > 0)
);

comment on table public.cosmetic_items is 'Cosmetic rewards and their unlock milestones; mirrors src/cosmetics/catalog.ts. Readable by everyone.';

alter table public.cosmetic_items enable row level security;
create policy "Cosmetic items are public" on public.cosmetic_items for select to anon, authenticated using (true);
revoke insert, update, delete on public.cosmetic_items from anon, authenticated;

-- Keep in step with CATALOG in src/cosmetics/catalog.ts.
insert into public.cosmetic_items (id, kind, stat, threshold) values
  ('flair_seedling',       'flair', 'games_total',       1),
  ('flair_apprentice',     'flair', 'bot_wins_easy',     1),
  ('flair_journeyman',     'flair', 'bot_wins_medium',   1),
  ('flair_first_harvest',  'flair', 'online_wins',       1),
  ('flair_hard_slayer',    'flair', 'bot_wins_hard',     1),
  ('flair_sower',          'flair', 'games_total',       50),
  ('flair_contender',      'flair', 'ranked_match_wins', 5),
  ('flair_gem',            'flair', 'peak_rating',       1800),
  ('title_patient_sower',  'title', 'games_total',       200),
  ('title_machine_tamer',  'title', 'bot_wins_hard',     10),
  ('title_harvester',      'title', 'online_wins',       10),
  ('title_well_keeper',    'title', 'online_wins',       50),
  ('title_seasoned_rival', 'title', 'ranked_match_wins', 25),
  ('title_centurion',      'title', 'ranked_match_wins', 100),
  ('title_rising_star',    'title', 'peak_rating',       1400),
  ('title_master_sower',   'title', 'peak_rating',       1600),
  ('title_grandmaster',    'title', 'peak_rating',       2000),
  ('title_thousand_seeds', 'title', 'games_total',       1000);

-- ---------------------------------------------------------------- unlocks

create table public.cosmetic_unlocks (
  player      uuid not null references public.profiles (id) on delete cascade,
  item        text not null references public.cosmetic_items (id) on delete cascade,
  unlocked_at timestamptz not null default now(),
  -- False until the player's browser has shown the "Unlocked!" card.
  seen        boolean not null default false,
  primary key (player, item)
);

comment on table public.cosmetic_unlocks is 'Items each player has earned. Written only by the functions in the cosmetics migration; readable by everyone.';

alter table public.cosmetic_unlocks enable row level security;
create policy "Unlocks are public" on public.cosmetic_unlocks for select to anon, authenticated using (true);
revoke insert, update, delete on public.cosmetic_unlocks from anon, authenticated;

-- ---------------------------------------------------------------- equipped

-- What each player shows: a flair beside their name and a title under it.
-- Only equip_cosmetic changes these (players may update only their username).
alter table public.profiles
  add column flair text references public.cosmetic_items (id) on delete set null,
  add column title text references public.cosmetic_items (id) on delete set null;

-- ---------------------------------------------------------------- internals

-- Creates p_player's stats row if it does not exist yet.
create function public.ensure_player_stats(p_player uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.player_stats (player_id) values (p_player) on conflict (player_id) do nothing;
$$;

-- Records every item p_player's stats now meet; returns the ids that are new.
-- Reads the milestone's counter by name from the stats row as JSON, so new
-- items need only a cosmetic_items row.
create function public.grant_cosmetics(p_player uuid) returns text[]
language sql security definer set search_path = '' as $$
  with earned as (
    insert into public.cosmetic_unlocks (player, item)
    select p_player, i.id
      from public.cosmetic_items i
      join public.player_stats s on s.player_id = p_player
     where (to_jsonb(s) ->> i.stat)::integer >= i.threshold
    on conflict (player, item) do nothing
    returning item
  )
  select coalesce(array_agg(item order by item), '{}') from earned;
$$;

revoke execute on function public.ensure_player_stats(uuid) from public, anon, authenticated;
revoke execute on function public.grant_cosmetics(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- online games

-- Counts a finished online game for both players and grants what it earned.
-- Games ended before each side finished a turn (4 half-moves: place and sow
-- each) are not counted, so a resignation at move one cannot farm wins.
create function public.count_finished_game() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  winner smallint := (new.result ->> 'winner')::smallint;
  seat   record;
begin
  if new.move_count < 4 then
    return null;
  end if;
  for seat in select * from (values (new.dark, 0::smallint), (new.light, 1::smallint)) as v (player, side) loop
    continue when seat.player is null;
    perform public.ensure_player_stats(seat.player);
    update public.player_stats
       set online_games = online_games + 1,
           online_wins  = online_wins + (winner is not distinct from seat.side)::int
     where player_id = seat.player;
    perform public.grant_cosmetics(seat.player);
  end loop;
  return null;
end;
$$;

create trigger games_count_finished
  after update of status on public.games
  for each row
  when (old.status is distinct from 'finished' and new.status = 'finished')
  execute function public.count_finished_game();

-- ---------------------------------------------------------------- ranked matches

-- Counts a rated ranked match for both players, raises their peak rating
-- (rate_match has already updated profiles.rating in this transaction), and
-- grants what it earned. Unrated matches (a deleted account) are skipped.
create function public.count_rated_match() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  winner text := new.result ->> 'winner';
  seat   record;
begin
  if new.rating_delta is null then
    return null;
  end if;
  for seat in select * from (values (new.player_a, 'a'), (new.player_b, 'b')) as v (player, role) loop
    continue when seat.player is null;
    perform public.ensure_player_stats(seat.player);
    update public.player_stats s
       set ranked_matches    = ranked_matches + 1,
           ranked_match_wins = ranked_match_wins + (winner is not distinct from seat.role)::int,
           peak_rating       = greatest(s.peak_rating, p.rating)
      from public.profiles p
     where s.player_id = seat.player and p.id = seat.player;
    perform public.grant_cosmetics(seat.player);
  end loop;
  return null;
end;
$$;

create trigger matches_count_rated
  after update of status on public.matches
  for each row
  when (old.status = 'active' and new.status = 'finished')
  execute function public.count_rated_match();

revoke execute on function public.count_finished_game() from public, anon, authenticated;
revoke execute on function public.count_rated_match() from public, anon, authenticated;

-- ---------------------------------------------------------------- browser calls

-- The signed-in player finished a game against the computer at p_level
-- ('easy' | 'medium' | 'hard'), winning if p_won. Reports closer together
-- than 20 seconds are ignored (no real game is that short). Returns the ids
-- of items this unlocked.
create function public.record_bot_game(p_level text, p_won boolean) returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then
    raise exception 'sign in first';
  end if;
  if p_level not in ('easy', 'medium', 'hard') then
    raise exception 'unknown computer level %', p_level;
  end if;
  perform public.ensure_player_stats(me);
  update public.player_stats
     set bot_games        = bot_games + 1,
         bot_wins_easy    = bot_wins_easy   + (p_won and p_level = 'easy')::int,
         bot_wins_medium  = bot_wins_medium + (p_won and p_level = 'medium')::int,
         bot_wins_hard    = bot_wins_hard   + (p_won and p_level = 'hard')::int,
         last_bot_game_at = now()
   where player_id = me
     and (last_bot_game_at is null or last_bot_game_at < now() - interval '20 seconds');
  if not found then
    return '{}';
  end if;
  return public.grant_cosmetics(me);
end;
$$;

-- Adds the computer games a player finished as a guest on this device to
-- their account. Allowed once per account; each count is capped at 200 and
-- wins at the games played. Returns the ids of items this unlocked.
create function public.merge_guest_progress(p_games integer, p_easy integer, p_medium integer, p_hard integer)
returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  me    uuid := (select auth.uid());
  games integer := least(greatest(coalesce(p_games, 0), 0), 200);
begin
  if me is null then
    raise exception 'sign in first';
  end if;
  perform public.ensure_player_stats(me);
  update public.player_stats
     set bot_games       = bot_games + games,
         bot_wins_easy   = bot_wins_easy   + least(greatest(coalesce(p_easy, 0), 0), games),
         bot_wins_medium = bot_wins_medium + least(greatest(coalesce(p_medium, 0), 0), games),
         bot_wins_hard   = bot_wins_hard   + least(greatest(coalesce(p_hard, 0), 0), games),
         guest_merged    = true
   where player_id = me and not guest_merged;
  if not found then
    return '{}';
  end if;
  return public.grant_cosmetics(me);
end;
$$;

-- Shows p_item as the signed-in player's flair or title (p_kind), or clears
-- that slot when p_item is null. The item must be of that kind and owned.
create function public.equip_cosmetic(p_kind text, p_item text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then
    raise exception 'sign in first';
  end if;
  if p_kind not in ('flair', 'title') then
    raise exception 'cannot equip a %', p_kind;
  end if;
  if p_item is not null and not exists (
    select 1 from public.cosmetic_unlocks u join public.cosmetic_items i on i.id = u.item
     where u.player = me and u.item = p_item and i.kind = p_kind
  ) then
    raise exception 'you have not unlocked %', p_item;
  end if;
  if p_kind = 'flair' then
    update public.profiles set flair = p_item where id = me;
  else
    update public.profiles set title = p_item where id = me;
  end if;
end;
$$;

-- Marks every unlock of the signed-in player as seen (after the browser has
-- shown them).
create function public.mark_cosmetics_seen() returns void
language sql security definer set search_path = '' as $$
  update public.cosmetic_unlocks set seen = true where player = (select auth.uid()) and not seen;
$$;

revoke execute on function public.record_bot_game(text, boolean) from public, anon;
revoke execute on function public.merge_guest_progress(integer, integer, integer, integer) from public, anon;
revoke execute on function public.equip_cosmetic(text, text) from public, anon;
revoke execute on function public.mark_cosmetics_seen() from public, anon;

-- ---------------------------------------------------------------- backfill

-- Counters for games and matches played before this migration, then the
-- items they earned (left unseen, so players get their "Unlocked!" cards).
insert into public.player_stats (player_id) select id from public.profiles on conflict (player_id) do nothing;

update public.player_stats s
   set online_games = c.games, online_wins = c.wins
  from (
    select seat.player, count(*)::int as games,
           count(*) filter (where (g.result ->> 'winner')::smallint = seat.side)::int as wins
      from public.games g
     cross join lateral (values (g.dark, 0::smallint), (g.light, 1::smallint)) as seat (player, side)
     where g.status = 'finished' and g.move_count >= 4 and seat.player is not null
     group by seat.player
  ) c
 where s.player_id = c.player;

update public.player_stats s
   set ranked_matches = c.matches, ranked_match_wins = c.wins
  from (
    select seat.player, count(*)::int as matches,
           count(*) filter (where m.result ->> 'winner' = seat.role)::int as wins
      from public.matches m
     cross join lateral (values (m.player_a, 'a'), (m.player_b, 'b')) as seat (player, role)
     where m.status = 'finished' and m.rating_delta is not null and seat.player is not null
     group by seat.player
  ) c
 where s.player_id = c.player;

update public.player_stats s
   set peak_rating = greatest(1200, p.rating,
                              coalesce((select max(h.rating_after) from public.rating_history h where h.player = s.player_id), 0))
  from public.profiles p
 where p.id = s.player_id;

select public.grant_cosmetics(id) from public.profiles;
