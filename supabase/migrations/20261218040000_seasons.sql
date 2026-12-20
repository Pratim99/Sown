-- Monthly seasons: a leaderboard that starts over each calendar month (UTC),
-- and trophies for the top three of every finished season.
--
-- * A player's season score is the rating they gained in ranked matches
--   during the month (it can be negative). Their Elo rating itself never
--   resets; a season only measures the month's climb.
-- * A player needs at least 3 rated matches in a month to place in its
--   season (SEASON_MIN_MATCHES in src/online/seasons.ts), so one lucky win
--   cannot top it.
-- * The top three of each finished season with a positive gain earn a
--   trophy (TROPHY_PLACES). Trophies are worked out from rating_history
--   whenever they are read, so nothing has to run when a month ends.
-- * rating_gains also serves the "This week" board, which used to add up
--   rating_history rows in the browser.
--
-- Both functions only read tables that are already public (rating_history),
-- so they run with the caller's rights.
--
-- Technical debt: season_trophies scans the whole history on every call.
-- Fine for now; once there are many seasons, store each finished season's
-- results in a table when the month closes.

create index rating_history_created_idx on public.rating_history (created_at);

-- Players' rating gained in ranked matches from p_from (inclusive) to p_to
-- (exclusive), among players with at least p_min_matches rated matches in
-- that time. Best first; tied gains share a place (1, 2, 2, 4). At most
-- p_limit rows (capped at 200).
create function public.rating_gains(p_from timestamptz, p_to timestamptz, p_min_matches integer, p_limit integer)
returns table (player uuid, gain integer, matches integer, place integer)
language sql stable set search_path = '' as $$
  select t.player, t.gain::integer, t.matches::integer, (rank() over (order by t.gain desc))::integer
    from (
      select h.player, sum(h.rating_after - h.rating_before) as gain, count(*) as matches
        from public.rating_history h
       where h.created_at >= p_from and h.created_at < p_to
       group by h.player
      having count(*) >= greatest(p_min_matches, 1)
    ) t
   order by t.gain desc, t.matches desc, t.player
   limit least(greatest(p_limit, 0), 200);
$$;

-- Trophies of the given players: one row per finished season (a month
-- before the current one, UTC) they finished in the top 3 of, with a
-- positive gain and at least 3 rated matches that month. `season` is the
-- first day of the month.
create function public.season_trophies(p_players uuid[])
returns table (player uuid, season date, place integer)
language sql stable set search_path = '' as $$
  select r.player, r.season, r.place
    from (
      select s.player, s.season, s.gain,
             (rank() over (partition by s.season order by s.gain desc))::integer as place
        from (
          select h.player, (date_trunc('month', h.created_at, 'UTC') at time zone 'UTC')::date as season,
                 sum(h.rating_after - h.rating_before) as gain
            from public.rating_history h
           where h.created_at < date_trunc('month', now(), 'UTC')
           group by 1, 2
          having count(*) >= 3
        ) s
    ) r
   where r.place <= 3 and r.gain > 0 and r.player = any (p_players)
   order by r.season desc, r.place;
$$;
