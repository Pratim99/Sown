-- Deleting an account no longer deletes games other people played.
--
-- Until now games.created_by was `on delete cascade` (from the first online
-- migration), so when a player deleted their account every game they had
-- created went with it, including finished games an opponent played and
-- still had in their history. Seats (dark, light, invited) were already
-- `on delete set null`; created_by now works the same way.
--
-- * created_by may be null from now on: "the creator deleted their account".
--   Code that reads it (src/shared/protocol.ts, server/game/service.ts) treats
--   null as nobody, so only the invited player can still join a waiting game.
-- * delete_my_account() first removes the caller's own still-waiting games
--   (an open invite or a rematch offer nobody has joined). Nobody played
--   them, and without a creator they would sit in the lobby forever.

alter table public.games alter column created_by drop not null;

alter table public.games drop constraint games_created_by_fkey;
alter table public.games
  add constraint games_created_by_fkey
  foreign key (created_by) references public.profiles (id) on delete set null;

comment on column public.games.created_by is 'Account that created the game; null once that account is deleted.';

-- Same as in 20261218100000_delete_my_account.sql, plus the clean-up of the
-- caller's waiting games. `create or replace` keeps the existing grants.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from public.games where created_by = me and status = 'waiting';
  delete from auth.users where id = me;
end;
$$;

comment on function public.delete_my_account() is 'Deletes the calling account and its unjoined games; other games keep an empty seat and creator.';
