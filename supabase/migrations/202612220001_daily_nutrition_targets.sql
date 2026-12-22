-- Optional account-wide daily targets. Existing accounts have no targets by default.
begin;

create table public.daily_nutrition_targets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  calories numeric check (calories > 0 and calories < 'Infinity'::numeric),
  protein numeric check (protein > 0 and protein < 'Infinity'::numeric),
  carbs numeric check (carbs > 0 and carbs < 'Infinity'::numeric),
  fat numeric check (fat > 0 and fat < 'Infinity'::numeric),
  check (not enabled or num_nonnulls(calories, protein, carbs, fat) > 0)
);

alter table public.daily_nutrition_targets enable row level security;
create policy targets_read on public.daily_nutrition_targets for select to authenticated using ((select auth.uid()) = user_id);
create policy targets_insert on public.daily_nutrition_targets for insert to authenticated with check ((select auth.uid()) = user_id);
create policy targets_update on public.daily_nutrition_targets for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.daily_nutrition_targets from public, anon, authenticated;
grant select, insert, update on public.daily_nutrition_targets to authenticated;

commit;
