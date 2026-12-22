-- One read-only RPC for the seven latest daily estimates.
begin;

create function public.latest_week_estimates(p_end_date date)
returns table(entry_date date, payload jsonb)
language sql stable security invoker set search_path = '' as $$
  select latest.entry_date, latest.payload
  from pg_catalog.generate_series(0, 6) as days(days_ago)
  cross join lateral (
    select estimate.entry_date, estimate.payload
    from public.nutrition_estimates estimate
    where estimate.user_id = (select auth.uid())
      and estimate.entry_date = p_end_date - days.days_ago
    order by estimate.created_at desc, estimate.estimate_id desc
    limit 1
  ) latest
  order by latest.entry_date;
$$;

revoke execute on function public.latest_week_estimates(date) from public, anon;
grant execute on function public.latest_week_estimates(date) to authenticated;

commit;
