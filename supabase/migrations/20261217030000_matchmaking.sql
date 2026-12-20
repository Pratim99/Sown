-- Matchmaking: a queue of players looking for an opponent, as an
-- alternative to invite links.
--
-- * One row per player who is looking (the primary key is the account), so a
--   player holds at most one place and the table never grows past the
--   number of accounts. Abandoned rows are cleared as others join.
-- * The game server function decides who to pair (server/game/matchmaking.ts
--   and src/shared/matchmaking.ts: first come, first served for casual;
--   closest Elo rating within a widening range for ranked). This file only
--   stores the queue and pairs two players atomically.
-- * A waiting browser checks in every few seconds (enter_queue refreshes
--   seen_at). Players not heard from recently are left out of pairing.
-- * When a player is paired by someone else's request, their row is marked
--   with the game and a trigger tells their browser on the private Realtime
--   channel "queue:<account id>", which only that account may listen to.
-- * Browsers cannot read or write the queue; only the game server function
--   (service role) can, through these functions.

create table public.match_queue (
  user_id   uuid primary key references public.profiles (id) on delete cascade,
  mode      text not null check (mode in ('casual', 'ranked')),
  -- The player's rating when they started waiting.
  rating    integer not null,
  joined_at timestamptz not null default now(),
  -- Last check-in from the player's browser.
  seen_at   timestamptz not null default now(),
  -- Set when the player is paired; the row is removed once their browser collects the game.
  game_id   uuid references public.games (id) on delete cascade
);

comment on table public.match_queue is 'Players looking for an opponent. Written only by the game Edge Function; not readable by browsers.';

-- Serves the search for opponents: waiting players of one mode, by rating.
create index match_queue_waiting_idx on public.match_queue (mode, rating) where game_id is null;

alter table public.match_queue enable row level security;
-- No policies: browsers (anon, authenticated) can neither read nor write the queue.
revoke all on public.match_queue from anon, authenticated;

-- ---------------------------------------------------------------- joining and checking in

-- Puts p_user in the queue for p_mode with their current rating, or, when they
-- are already waiting for p_mode and were heard from within p_stale_ms,
-- refreshes seen_at so they keep their place. A row that is already paired is
-- returned unchanged (the caller hands over the game). Also clears rows
-- abandoned for more than 10 minutes.
create function public.enter_queue(p_user uuid, p_mode text, p_stale_ms integer) returns public.match_queue
language plpgsql security definer set search_path = '' as $$
declare
  q     public.match_queue;
  had   boolean;
  r     integer;
begin
  delete from public.match_queue
   where user_id in (select user_id from public.match_queue
                      where seen_at < now() - interval '10 minutes' and user_id <> p_user
                      for update skip locked);

  select * into q from public.match_queue where user_id = p_user for update;
  had := found;
  if had and q.game_id is not null then
    return q;
  end if;

  if had and q.mode = p_mode and q.seen_at >= now() - p_stale_ms * interval '1 millisecond' then
    update public.match_queue set seen_at = now() where user_id = p_user returning * into q;
    return q;
  end if;

  select rating into r from public.profiles where id = p_user;
  if r is null then
    raise exception 'no profile for %', p_user;
  end if;
  insert into public.match_queue (user_id, mode, rating)
  values (p_user, p_mode, r)
  on conflict (user_id) do update
     set mode = excluded.mode, rating = excluded.rating, joined_at = now(), seen_at = now(), game_id = null
  returning * into q;
  return q;
end;
$$;

revoke execute on function public.enter_queue(uuid, text, integer) from public, anon, authenticated;

-- Other players waiting for p_mode (not p_user), heard from within p_stale_ms,
-- with a rating in [p_min, p_max] (NULL: no bound), longest waiting first.
create function public.queue_candidates(
  p_user uuid, p_mode text, p_min integer, p_max integer, p_stale_ms integer, p_limit integer
) returns setof public.match_queue
language sql stable security definer set search_path = '' as $$
  select *
    from public.match_queue
   where mode = p_mode
     and game_id is null
     and user_id <> p_user
     and seen_at >= now() - p_stale_ms * interval '1 millisecond'
     and (p_min is null or rating >= p_min)
     and (p_max is null or rating <= p_max)
   order by joined_at
   limit least(greatest(p_limit, 1), 200);
$$;

revoke execute on function public.queue_candidates(uuid, text, integer, integer, integer, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------- pairing

-- Pairs p_caller with p_other if both are still waiting for p_mode: creates
-- the game, already active (and for ranked its match, whose player A is
-- whoever waited longer), with p_caller playing p_caller_side (in game 1).
-- Removes the caller's row and marks the other's with the game, which the
-- trigger below announces to them. Returns NULL, changing nothing, if either
-- player has left or been paired meanwhile, or if both are the same account.
create function public.pair_from_queue(
  p_caller       uuid,
  p_other        uuid,
  p_mode         text,
  p_caller_side  smallint,
  p_clock_ms     jsonb,
  p_increment_ms integer
) returns public.games
language plpgsql security definer set search_path = '' as $$
declare
  me    public.match_queue;
  them  public.match_queue;
  a     uuid;
  b     uuid;
  dark  uuid;
  m     uuid;
  g     public.games;
begin
  if p_caller = p_other or p_caller_side not in (0, 1) then
    return null;
  end if;
  -- Lock both rows in a fixed order so two pairings at once cannot deadlock.
  perform 1 from public.match_queue where user_id in (p_caller, p_other) order by user_id for update;
  select * into me from public.match_queue where user_id = p_caller;
  if not found or me.game_id is not null or me.mode <> p_mode then
    return null;
  end if;
  select * into them from public.match_queue where user_id = p_other;
  if not found or them.game_id is not null or them.mode <> p_mode then
    return null;
  end if;

  dark := case when p_caller_side = 0 then p_caller else p_other end;
  a := case when them.joined_at < me.joined_at then p_other else p_caller end;
  b := case when a = p_caller then p_other else p_caller end;

  insert into public.games (mode, status, dark, light, created_by, clock_ms, increment_ms, turn_started_at)
  values (p_mode, 'active', dark, case when dark = p_caller then p_other else p_caller end, a, p_clock_ms, p_increment_ms, now())
  returning * into g;

  if p_mode = 'ranked' then
    insert into public.matches (player_a, player_b, a_first_side, current_game)
    values (a, b, case when dark = a then 0 else 1 end, g.id)
    returning id into m;
    update public.games set match_id = m, match_game = 1 where id = g.id returning * into g;
  end if;

  delete from public.match_queue where user_id = p_caller;
  update public.match_queue set game_id = g.id where user_id = p_other;
  return g;
end;
$$;

revoke execute on function public.pair_from_queue(uuid, uuid, text, smallint, jsonb, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------- live updates

-- Tells a waiting player that someone paired with them, on their private
-- channel "queue:<account id>". Only the game's id is sent.
create function public.broadcast_queue_match() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.game_id is not null and old.game_id is distinct from new.game_id then
    perform realtime.send(jsonb_build_object('game_id', new.game_id), 'matched', 'queue:' || new.user_id::text, true);
  end if;
  return null;
end;
$$;

create trigger match_queue_broadcast
  after update on public.match_queue
  for each row execute function public.broadcast_queue_match();

-- A signed-in player may listen only to their own queue channel; nobody may send on it.
create policy "Players can listen to their own queue channel" on realtime.messages
  for select to authenticated
  using (realtime.topic() = 'queue:' || (select auth.uid())::text and realtime.messages.extension = 'broadcast');
