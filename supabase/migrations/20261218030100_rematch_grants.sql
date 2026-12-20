-- Privileges for rematches (see 20261218030000_rematch.sql). Browsers read
-- games column by column (the invite code stays hidden), so the new columns
-- need their own grants. Only the game server function may offer a rematch.
grant select (rematch_of, rematch_game, invited) on public.games to anon, authenticated;
grant execute on function public.offer_rematch(uuid, jsonb) to service_role;
