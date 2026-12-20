-- Privileges for player stats (see 20261218010000_player_stats.sql).
-- Stats are readable by everyone; only rate_match (run by the game server
-- function as service role) writes them.
grant select on public.player_stats to anon, authenticated;
grant select, insert, update on public.player_stats to service_role;
grant execute on function public.record_match_result(uuid, boolean) to service_role;
