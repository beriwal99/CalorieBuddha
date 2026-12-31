-- One row per logged day. Limit each request to a calendar month.
create function public.daily_trends_with_plans(p_start date, p_end date)
returns table(entry_date date, calories numeric, protein numeric, carbs numeric, fat numeric, partial boolean, has_plans boolean)
language sql stable security invoker set search_path = '' as $$
  with latest as (
    select distinct on (e.entry_date) e.entry_date, e.payload
    from public.nutrition_estimates e
    where e.user_id = (select auth.uid())
      and e.entry_date between p_start and p_end
      and p_end - p_start between 0 and 30
    order by e.entry_date, e.created_at desc, e.estimate_id desc
  )
  select l.entry_date,
    sum((food->'nutrients'->>'calories')::numeric) filter (where food->>'status' = 'eaten'),
    sum((food->'nutrients'->>'protein')::numeric) filter (where food->>'status' = 'eaten'),
    sum((food->'nutrients'->>'carbs')::numeric) filter (where food->>'status' = 'eaten'),
    sum((food->'nutrients'->>'fat')::numeric) filter (where food->>'status' = 'eaten'),
    bool_or(food->>'status' <> 'planned' and (food->>'status' = 'unclear' or food->>'nutrients' is null)),
    bool_or(food->>'status' = 'planned')
  from latest l
  cross join lateral jsonb_array_elements(l.payload->'estimate'->'items') food
  group by l.entry_date
  order by l.entry_date;
$$;

revoke execute on function public.daily_trends_with_plans(date, date) from public, anon;
grant execute on function public.daily_trends_with_plans(date, date) to authenticated;
