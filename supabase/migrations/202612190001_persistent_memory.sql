-- Apply once in the Supabase SQL editor or through the Supabase CLI.
create table public.diary_entries (
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_date date not null,
  note text not null default '',
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, entry_date),
  check (char_length(note) <= 25000)
);

-- One logical reference ID, append-only versions. The kind distinguishes the three memory types.
create table public.memory_versions (
  user_id uuid not null references auth.users(id) on delete cascade,
  memory_id uuid not null,
  version integer not null check (version > 0),
  kind text not null check (kind in ('meal', 'label', 'measurement')),
  name text not null default '' check (char_length(name) <= 200),
  aliases text[] not null default '{}',
  content text not null check (char_length(content) between 1 and 12000),
  created_at timestamptz not null default now(),
  primary key (user_id, memory_id, version)
);

create table public.nutrition_estimates (
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_date date not null,
  estimate_id text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, estimate_id),
  check (jsonb_typeof(payload) = 'object')
);
create index nutrition_estimates_by_day on public.nutrition_estimates (user_id, entry_date, created_at desc);

alter table public.diary_entries enable row level security;
alter table public.memory_versions enable row level security;
alter table public.nutrition_estimates enable row level security;

create policy diary_read on public.diary_entries for select to authenticated using ((select auth.uid()) = user_id);
create policy diary_insert on public.diary_entries for insert to authenticated with check ((select auth.uid()) = user_id);
create policy diary_update on public.diary_entries for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy memory_read on public.memory_versions for select to authenticated using ((select auth.uid()) = user_id);
create policy memory_insert on public.memory_versions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy estimate_read on public.nutrition_estimates for select to authenticated using ((select auth.uid()) = user_id);
create policy estimate_insert on public.nutrition_estimates for insert to authenticated with check ((select auth.uid()) = user_id);

revoke all on public.diary_entries, public.memory_versions, public.nutrition_estimates from anon, authenticated;
grant select, insert, update on public.diary_entries to authenticated;
grant select, insert on public.memory_versions, public.nutrition_estimates to authenticated;

-- The estimation service reads just current memory versions, with the owner's RLS intact.
create view public.current_memory_versions with (security_invoker = true) as
  select distinct on (user_id, memory_id) user_id, memory_id, version, kind, name, aliases, content, created_at
  from public.memory_versions order by user_id, memory_id, version desc;
revoke all on public.current_memory_versions from anon, authenticated;
grant select on public.current_memory_versions to authenticated;

-- Optimistic concurrency: a second device cannot silently overwrite a newer diary revision.
create function public.save_diary_entry(p_date date, p_note text, p_revision integer)
returns integer language plpgsql security invoker set search_path = '' as $$
declare next_revision integer;
begin
  if p_revision = 0 then
    insert into public.diary_entries (user_id, entry_date, note)
    values (auth.uid(), p_date, p_note)
    on conflict (user_id, entry_date) do nothing
    returning revision into next_revision;
  else
    update public.diary_entries set note = p_note, revision = revision + 1, updated_at = now()
    where user_id = auth.uid() and entry_date = p_date and revision = p_revision
    returning revision into next_revision;
  end if;
  return next_revision;
end;
$$;
revoke execute on function public.save_diary_entry(date, text, integer) from public, anon;
grant execute on function public.save_diary_entry(date, text, integer) to authenticated;
