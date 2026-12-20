-- Players who leave a game (see src/shared/presence.ts and server/game/abandon.ts).
--
-- While a seated player uses the game page, their browser reports activity
-- every few seconds; the game server function stores the time here. The
-- opponent of a player who has been idle for 2 minutes in their own turn may
-- then end the game in their favour (a ranked match: the whole match).
--
-- Kept apart from `games` on purpose: a change to a games row is broadcast to
-- both players, and activity reports would flood that channel.

create table public.game_activity (
  game_id   uuid not null references public.games (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  active_at timestamptz not null default now(),
  primary key (game_id, user_id)
);

comment on table public.game_activity is 'Last activity of each seated player per game. Written only by the game Edge Function; not readable by browsers.';

alter table public.game_activity enable row level security;
-- No policies: browsers can neither read nor write it.
revoke all on public.game_activity from anon, authenticated;

-- Records that p_user is active in p_game now, by the database's clock (the
-- same clock that starts turns), so the idle check compares like with like.
create function public.touch_game_activity(p_game uuid, p_user uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.game_activity (game_id, user_id, active_at)
  values (p_game, p_user, now())
  on conflict (game_id, user_id) do update set active_at = excluded.active_at;
$$;

revoke execute on function public.touch_game_activity(uuid, uuid) from public, anon, authenticated;
