-- Privileges for cosmetic rewards (see 20261218020000_cosmetics.sql).
-- Everyone may read the items and who has unlocked what. Signed-in players
-- change their own rewards only through the four functions below. The game
-- server function needs nothing new: the counting runs in triggers.
grant select on public.cosmetic_items, public.cosmetic_unlocks to anon, authenticated, service_role;
grant execute on function public.record_bot_game(text, boolean) to authenticated;
grant execute on function public.merge_guest_progress(integer, integer, integer, integer) to authenticated;
grant execute on function public.equip_cosmetic(text, text) to authenticated;
grant execute on function public.mark_cosmetics_seen() to authenticated;
