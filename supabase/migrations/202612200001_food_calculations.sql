-- Additive migration. Historical diary and nutrition_estimates rows are never rewritten.
begin;

create table public.food_calculations (
  user_id uuid not null references auth.users(id) on delete cascade,
  calculation_id uuid not null default gen_random_uuid(),
  fingerprint text not null,
  food_name text not null,
  aliases text[] not null default '{}',
  search_terms text[] not null default '{}',
  portion_description text not null,
  quantity numeric check (quantity is null or quantity > 0),
  unit text,
  composition jsonb,
  nutrients jsonb not null check (jsonb_typeof(nutrients) = 'object'),
  assumption text not null,
  source text not null check (source in ('user label','web label','estimate')),
  source_urls text[] not null default '{}',
  dependency_mode text not null check (dependency_mode in ('explicit','inferred')),
  cache_eligible boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (user_id, calculation_id),
  unique (user_id, fingerprint)
);

create table public.calculation_memory_dependencies (
  user_id uuid not null,
  calculation_id uuid not null,
  memory_id uuid not null,
  memory_version integer not null,
  primary key (user_id, calculation_id, memory_id, memory_version),
  foreign key (user_id, calculation_id) references public.food_calculations(user_id, calculation_id) on delete cascade,
  foreign key (user_id, memory_id, memory_version) references public.memory_versions(user_id, memory_id, version) on delete cascade
);

create table public.estimate_food_calculations (
  user_id uuid not null,
  estimate_id text not null,
  entry_date date not null,
  item_index integer not null check (item_index >= 0),
  calculation_id uuid not null,
  primary key (user_id, estimate_id, item_index),
  foreign key (user_id, estimate_id) references public.nutrition_estimates(user_id, estimate_id) on delete cascade,
  foreign key (user_id, calculation_id) references public.food_calculations(user_id, calculation_id) on delete cascade
);

create index food_calculations_terms_idx on public.food_calculations using gin(search_terms);
create index food_calculations_owner_idx on public.food_calculations(user_id, created_at desc);
create index calculation_dependencies_memory_idx on public.calculation_memory_dependencies(user_id, memory_id, memory_version);
create index estimate_calculation_history_idx on public.estimate_food_calculations(user_id, calculation_id, entry_date desc, estimate_id);

alter table public.food_calculations enable row level security;
alter table public.calculation_memory_dependencies enable row level security;
alter table public.estimate_food_calculations enable row level security;
create policy calculations_read on public.food_calculations for select to authenticated using ((select auth.uid()) = user_id);
create policy dependencies_read on public.calculation_memory_dependencies for select to authenticated using ((select auth.uid()) = user_id);
create policy estimate_links_read on public.estimate_food_calculations for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.food_calculations, public.calculation_memory_dependencies, public.estimate_food_calculations from public, anon, authenticated;
grant select on public.food_calculations, public.calculation_memory_dependencies, public.estimate_food_calculations to authenticated;

-- Lexical terms for the GIN index. The app also normalizes Hinglish query terms.
create function public.calculation_search_terms(p_text text) returns text[]
language sql immutable security invoker set search_path = '' as $$
  select coalesce(array_agg(distinct word order by word), '{}')
  from regexp_split_to_table(
    regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p_text,'')), '\m(pohe|pohaa)\M','poha','g'),
      '\m(katorii|katoris|katoriyaa|katoriyan)\M','katori','g'),
      '\m(bhar|bharke|bhaar)[[:space:]]*(paet|pet|pait|peit)\M|\m(paet|pet|pait|peit)[[:space:]]*bharke\M','bhar pet','g'), '[^[:alnum:]]+') word
  where char_length(word) > 2 and word !~ '^[0-9]'
    and word <> all(string_to_array('the my our your have had ate eaten planned planning later today tomorrow yesterday breakfast lunch dinner snack update actually cooked food meal usual regular saved recipe product home homemade family ghar gharwala hamare hamara humare humara mere mera meri hamesha bana hua khaya khaye phir with and for from was are one two three about approximately around serving servings grams gram scoop cup calories protein carbs fat brand plain',' '));
$$;

-- Reconstruct a validated calculation from an immutable estimate snapshot. Old snapshots only
-- recorded estimate-level memories, so their dependencies are marked inferred, never explicit.
create function public.register_estimate_food_calculations(p_user uuid, p_estimate_id text, p_date date, p_payload jsonb, p_created_at timestamptz)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb; idx integer; meta jsonb; snapshot_refs jsonb; dependency jsonb;
  deps jsonb; valid_deps jsonb; mode text; eligible boolean; calc uuid; existing uuid;
  food_name text; portion text; aliases text[]; terms text[]; description_terms text[];
  qty numeric; unit_name text; composition_value jsonb; v_source_urls text[]; signature text;
begin
  if auth.uid() is not null and auth.uid() <> p_user then raise exception 'Cannot register another user''s calculations'; end if;
  if jsonb_typeof(p_payload#>'{estimate,items}') is distinct from 'array' then return; end if;
  snapshot_refs := coalesce(p_payload#>'{estimate,references}', p_payload#>'{input,references}', '[]'::jsonb);
  if jsonb_typeof(snapshot_refs) <> 'array' then snapshot_refs := '[]'::jsonb; end if;
  for item, idx in select value, (ordinality - 1)::integer from jsonb_array_elements(p_payload#>'{estimate,items}') with ordinality loop
    if exists(select 1 from public.estimate_food_calculations l where l.user_id=p_user and l.estimate_id=p_estimate_id and l.item_index=idx) then continue; end if;
    if jsonb_typeof(item->'nutrients') is distinct from 'object' or item->>'status' not in ('eaten','planned')
      or item->>'name' is null or item->>'portion' is null or item->>'assumption' is null
      or item->>'source' not in ('user label','web label','estimate') then continue; end if;
    meta := coalesce(item->'calculationDetails','{}'::jsonb);
    food_name := coalesce(nullif(meta->>'name',''), item->>'name'); portion := item->>'portion';
    aliases := array(select value from jsonb_array_elements_text(case when jsonb_typeof(meta->'aliases')='array' then meta->'aliases' else '[]'::jsonb end));
    v_source_urls := array(select value from jsonb_array_elements_text(case when jsonb_typeof(item->'sourceUrls')='array' then item->'sourceUrls' else '[]'::jsonb end));
    terms := public.calculation_search_terms(food_name || ' ' || (item->>'name') || ' ' || array_to_string(aliases,' '));
    description_terms := public.calculation_search_terms((item->>'name') || ' ' || portion || ' ' || (item->>'assumption'));
    qty := case when jsonb_typeof(meta->'quantity')='number' and (meta->>'quantity')::numeric > 0 then (meta->>'quantity')::numeric else null end;
    unit_name := nullif(meta->>'unit',''); composition_value := case when jsonb_typeof(meta->'composition')='object' then meta->'composition' else null end;
    eligible := coalesce(p_payload#>>'{estimate,workflowVersion}','') = '2';
    existing := null;
    -- Existing IDs are accepted only for exactly identical calculation values and the same owner.
    if coalesce(item->>'calculationId','') ~ '^[0-9a-fA-F-]{36}$' then
      select c.calculation_id into existing from public.food_calculations c where c.user_id=p_user and c.calculation_id=(item->>'calculationId')::uuid
        and c.portion_description=portion and c.nutrients=item->'nutrients' and c.assumption=item->>'assumption' and c.source=item->>'source' and c.source_urls=v_source_urls;
    end if;
    if existing is not null then
      insert into public.estimate_food_calculations values(p_user,p_estimate_id,p_date,idx,existing) on conflict do nothing;
      continue;
    end if;
    if jsonb_typeof(item->'memoryDependencies')='array' then
      deps := item->'memoryDependencies'; mode := coalesce(item->>'dependencyMode','explicit');
      if mode not in ('explicit','inferred') then mode := 'inferred'; end if;
    else
      mode := 'inferred';
      -- For legacy items, match the relevant snapshot names/aliases against the item's description,
      -- then include labels that match the ingredients of a matched meal.
      with refs as (select value r from jsonb_array_elements(snapshot_refs)),
      direct as (select r from refs where public.calculation_search_terms(coalesce(r->>'name','') || ' ' || coalesce(r->'aliases','[]'::jsonb)::text || ' ' || split_part(coalesce(r->>'content',''),':',1)) && description_terms),
      matches as (select r from direct union select refs.r from refs where refs.r->>'kind'='label' and exists(select 1 from direct d where d.r->>'kind'='meal' and public.calculation_search_terms(coalesce(refs.r->>'name','') || ' ' || coalesce(refs.r->'aliases','[]'::jsonb)::text) && public.calculation_search_terms(coalesce(d.r->>'content',''))))
      select coalesce(jsonb_agg(jsonb_build_object('memoryId',r->>'memory_id','version',r->'version') order by r->>'memory_id'), '[]'::jsonb) into deps from matches;
      if jsonb_array_length(snapshot_refs)=0 and (coalesce(p_payload#>>'{input,shake}','')<>'' or coalesce(p_payload#>>'{input,labels}','')<>'') then eligible := false; end if;
    end if;
    -- A reference from a browser or older snapshot might not exist in the account. Preserve the
    -- calculation and history, but exclude it from reuse when its dependency cannot be verified.
    valid_deps := '[]'::jsonb;
    for dependency in select distinct value from jsonb_array_elements(deps) loop
      if coalesce(dependency->>'memoryId','') ~ '^[0-9a-fA-F-]{36}$' and coalesce(dependency->>'version','') ~ '^[0-9]+$'
        and exists(select 1 from public.memory_versions m where m.user_id=p_user and m.memory_id=(dependency->>'memoryId')::uuid and m.version=(dependency->>'version')::integer
          and not exists(select 1 from jsonb_array_elements(snapshot_refs) r where r->>'memory_id'=dependency->>'memoryId' and r->>'version'=dependency->>'version' and r->>'content' is distinct from m.content)) then
        valid_deps := valid_deps || jsonb_build_array(dependency);
      else eligible := false;
      end if;
    end loop;
    select coalesce(jsonb_agg(value order by value->>'memoryId',value->>'version'),'[]'::jsonb) into valid_deps from jsonb_array_elements(valid_deps);
    -- Include the calculation outcome in the fingerprint so divergent past estimates stay distinct.
    signature := md5(jsonb_build_array(lower(food_name),lower(portion),qty,unit_name,composition_value,item->'nutrients',item->>'assumption',item->>'source',v_source_urls,valid_deps,mode,eligible)::text);
    insert into public.food_calculations(user_id,fingerprint,food_name,aliases,search_terms,portion_description,quantity,unit,composition,nutrients,assumption,source,source_urls,dependency_mode,cache_eligible,created_at)
      values(p_user,signature,food_name,aliases,terms,portion,qty,unit_name,composition_value,item->'nutrients',item->>'assumption',item->>'source',v_source_urls,mode,eligible,p_created_at)
      on conflict (user_id,fingerprint) do nothing returning calculation_id into calc;
    if calc is null then select c.calculation_id into calc from public.food_calculations c where c.user_id=p_user and c.fingerprint=signature; end if;
    for dependency in select value from jsonb_array_elements(valid_deps) loop
      insert into public.calculation_memory_dependencies values(p_user,calc,(dependency->>'memoryId')::uuid,(dependency->>'version')::integer) on conflict do nothing;
    end loop;
    insert into public.estimate_food_calculations values(p_user,p_estimate_id,p_date,idx,calc) on conflict do nothing;
  end loop;
end;
$$;

create function public.register_new_estimate_calculations() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.register_estimate_food_calculations(new.user_id,new.estimate_id,new.entry_date,new.payload,new.created_at);
  return new;
end;
$$;
create trigger register_estimate_calculations after insert on public.nutrition_estimates
for each row execute function public.register_new_estimate_calculations();

-- Query the indexed calculation catalog, reject stale dependencies, and return only compact
-- food records connected to the latest estimate of an earlier date. No diary payloads leave SQL.
create function public.search_food_calculations(p_terms text[], p_date date, p_limit integer default 24)
returns table(calculation_id uuid, estimate_id text, entry_date date, item_index integer, item jsonb)
language sql stable security invoker set search_path = '' as $$
  select c.calculation_id, l.estimate_id, l.entry_date, l.item_index,
    jsonb_build_object('name',c.food_name,'portion',c.portion_description,'status','eaten','nutrients',c.nutrients,'assumption',c.assumption,'clarification',null,'source',c.source,'sourceUrls',c.source_urls,
      'calculationId',c.calculation_id,'calculationDetails',jsonb_build_object('name',c.food_name,'aliases',c.aliases,'quantity',c.quantity,'unit',c.unit,'composition',c.composition),
      'memoryDependencies',coalesce((select jsonb_agg(jsonb_build_object('memoryId',d.memory_id,'version',d.memory_version) order by d.memory_id) from public.calculation_memory_dependencies d where d.user_id=c.user_id and d.calculation_id=c.calculation_id),'[]'::jsonb),'dependencyMode',c.dependency_mode)
  from public.food_calculations c
  cross join lateral (
    select link.estimate_id,link.entry_date,link.item_index
    from public.estimate_food_calculations link join public.nutrition_estimates e on e.user_id=link.user_id and e.estimate_id=link.estimate_id
    where link.user_id=c.user_id and link.calculation_id=c.calculation_id and link.entry_date<p_date
      and not exists(select 1 from public.nutrition_estimates newer where newer.user_id=e.user_id and newer.entry_date=e.entry_date and (newer.created_at,newer.estimate_id)>(e.created_at,e.estimate_id))
    order by link.entry_date desc,e.created_at desc,link.item_index limit 1
  ) l
  where c.user_id=(select auth.uid()) and c.cache_eligible and c.search_terms && p_terms
    and not exists(select 1 from public.calculation_memory_dependencies d where d.user_id=c.user_id and d.calculation_id=c.calculation_id and not exists(select 1 from public.current_memory_versions v where v.user_id=d.user_id and v.memory_id=d.memory_id and v.version=d.memory_version))
  order by (select count(*) from unnest(c.search_terms) word where word=any(p_terms)) desc,l.entry_date desc,c.created_at desc,c.calculation_id
  limit greatest(0,least(coalesce(p_limit,24),64));
$$;

-- Same-day snapshots retain old JSON; enrich them at read time with catalog IDs and dependencies.
create function public.estimate_calculation_links(p_estimate_id text)
returns table(item_index integer, calculation_id uuid, memory_dependencies jsonb, dependency_mode text, cache_eligible boolean)
language sql stable security invoker set search_path = '' as $$
  select l.item_index,c.calculation_id,coalesce((select jsonb_agg(jsonb_build_object('memoryId',d.memory_id,'version',d.memory_version) order by d.memory_id) from public.calculation_memory_dependencies d where d.user_id=c.user_id and d.calculation_id=c.calculation_id),'[]'::jsonb),c.dependency_mode,c.cache_eligible
  from public.estimate_food_calculations l join public.food_calculations c on c.user_id=l.user_id and c.calculation_id=l.calculation_id where l.user_id=(select auth.uid()) and l.estimate_id=p_estimate_id;
$$;

revoke execute on function public.calculation_search_terms(text), public.register_estimate_food_calculations(uuid,text,date,jsonb,timestamptz), public.register_new_estimate_calculations(), public.search_food_calculations(text[],date,integer), public.estimate_calculation_links(text) from public,anon;
grant execute on function public.calculation_search_terms(text), public.search_food_calculations(text[],date,integer), public.estimate_calculation_links(text) to authenticated;

-- Backfill every calculated item from every historical estimate, leaving the original snapshots intact.
do $$ declare e record; begin
  for e in select user_id,estimate_id,entry_date,payload,created_at from public.nutrition_estimates order by entry_date,created_at,estimate_id loop
    perform public.register_estimate_food_calculations(e.user_id,e.estimate_id,e.entry_date,e.payload,e.created_at);
  end loop;
end $$;
commit;
