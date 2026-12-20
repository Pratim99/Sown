-- Players can delete their own account from inside the game. The App Store
-- and Google Play both require this for any app that lets people create an
-- account, and it is just as useful on the website.
--
-- * `delete_my_account()` deletes the caller's row in auth.users and nothing
--   else; it takes no arguments, so it can never be pointed at someone else.
-- * Everything tied to the account goes with it through the foreign keys
--   already in place: the profile (rating, record), rating history, rate
--   limit counters, matchmaking entry and activity rows are deleted; the
--   player's seat in other people's games and matches becomes empty
--   (on delete set null), so opponents keep their history.
-- * Games the player CREATED are deleted with them (games.created_by is
--   on delete cascade). Changed in 20261220000000_keep_games_of_deleted_accounts.sql:
--   those games are now kept too, and only unjoined waiting games go.
create function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from auth.users where id = me;
end;
$$;

comment on function public.delete_my_account() is 'Deletes the calling account and, through foreign keys, everything tied to it.';
