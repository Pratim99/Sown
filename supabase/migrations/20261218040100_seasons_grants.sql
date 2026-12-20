-- Privileges for seasons (see 20261218020000_seasons.sql). Both functions
-- read only public data, so anyone may call them, signed in or not.
grant execute on function public.rating_gains(timestamptz, timestamptz, integer, integer) to anon, authenticated, service_role;
grant execute on function public.season_trophies(uuid[]) to anon, authenticated, service_role;
