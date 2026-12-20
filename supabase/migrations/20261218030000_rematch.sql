-- Rematches (server/game/rematch.ts): after a casual game, or the last game
-- of a ranked match, either player may offer to play again with colours
-- swapped.
--
-- * An offer is a waiting game with no invite code; only `invited` may join
--   it. `rematch_of` is the finished game it follows, and that game's
--   `rematch_game` points back at it, so the opponent, whose screen still
--   shows the finished game, learns of the offer from its live update.
-- * offer_rematch creates the offer and links it atomically. A finished game
--   gets at most one rematch: if both players ask at once, the second call
--   gets the first offer back (and the game function accepts it for them).
-- * Accepting is joining (start_game, which starts a new match if ranked);
--   declining or withdrawing is cancelling the waiting game.
-- * The finished game's player history (lobby "Recent games") reads games by
--   player, which games_dark_idx and games_light_idx already serve.

alter table public.games
  add column rematch_of   uuid references public.games (id) on delete set null,
  add column rematch_game uuid references public.games (id) on delete set null,
  add column invited      uuid references public.profiles (id) on delete set null;

comment on column public.games.rematch_of is 'Rematch offers only: the finished game this one follows.';
comment on column public.games.rematch_game is 'The rematch offered after this game, once someone has asked for one.';
comment on column public.games.invited is 'Rematch offers only: the one account that may join this waiting game.';

-- Creates rematch offer p_offer (created_by, invited, dark, light, mode,
-- clock_ms, increment_ms) after finished game p_old and links p_old to it.
-- If p_old already has a rematch, creates nothing and returns that game.
-- The game function has already checked who may ask, and for which game.
create function public.offer_rematch(p_old uuid, p_offer jsonb) returns public.games
language plpgsql security definer set search_path = '' as $$
declare
  old public.games;
  g   public.games;
begin
  select * into old from public.games where id = p_old for update;
  if not found or old.status <> 'finished' then
    raise exception 'game % cannot have a rematch', p_old;
  end if;
  if old.rematch_game is not null then
    select * into g from public.games where id = old.rematch_game;
    if found then
      return g;
    end if;
  end if;

  insert into public.games (status, mode, created_by, invited, dark, light, clock_ms, increment_ms, rematch_of)
  values ('waiting', p_offer ->> 'mode', (p_offer ->> 'created_by')::uuid, (p_offer ->> 'invited')::uuid,
          (p_offer ->> 'dark')::uuid, (p_offer ->> 'light')::uuid,
          p_offer -> 'clock_ms', (p_offer ->> 'increment_ms')::integer, p_old)
  returning * into g;

  -- Updating the old game broadcasts it, which tells the opponent's screen.
  update public.games set rematch_game = g.id, updated_at = now() where id = p_old;
  return g;
end;
$$;

revoke execute on function public.offer_rematch(uuid, jsonb) from public, anon, authenticated;
