-- Privileges for account deletion (see 20261218100000_delete_my_account.sql).
-- Only signed-in players may call it; functions are executable by PUBLIC by
-- default, so that is taken away first.
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
