-- Preserve Devanagari vowel signs and join consonants for indexed food searches.
-- This migration only refreshes derived search metadata for existing calculations.
begin;

create or replace function public.calculation_search_terms(p_text text) returns text[]
language sql immutable security invoker set search_path = '' as $$
  select coalesce(array_agg(distinct word order by word), '{}')
  from regexp_split_to_table(
    regexp_replace(regexp_replace(regexp_replace(
      lower(translate(normalize(coalesce(p_text,''), NFKC), U&'\200C\200D', '')),
      '\m(pohe|pohaa)\M','poha','g'),
      '\m(katorii|katoris|katoriyaa|katoriyan)\M','katori','g'),
      '\m(bhar|bharke|bhaar)[[:space:]]*(paet|pet|pait|peit)\M|\m(paet|pet|pait|peit)[[:space:]]*bharke\M','bhar pet','g'),
    U&'[^[:alnum:]\0300-\036F\0900-\0963\0966-\096F\0971-\097F]+') word
  where char_length(word) > 2 and word !~ U&'^[0-9\0966-\096F]'
    and word <> all(string_to_array('the my our your have had ate eaten planned planning later today tomorrow yesterday breakfast lunch dinner snack update actually cooked food meal usual regular saved recipe product home homemade family ghar gharwala hamare hamara humare humara mere mera meri hamesha bana hua khaya khaye phir with and for from was are one two three about approximately around serving servings grams gram scoop cup calories protein carbs fat brand plain',' '));
$$;

-- Retain the previous terms because an estimate's display name can differ from the
-- canonical food name. Recover complete native-script terms from stored aliases.
with refreshed as (
  select user_id, calculation_id, array(
    select distinct term from unnest(search_terms ||
      public.calculation_search_terms(concat_ws(' ', food_name, array_to_string(aliases,' ')))) as term
    order by term
  ) as terms
  from public.food_calculations
)
update public.food_calculations c
set search_terms = refreshed.terms
from refreshed
where c.user_id = refreshed.user_id and c.calculation_id = refreshed.calculation_id
  and c.search_terms is distinct from refreshed.terms;

-- An identical calculation can arrive with additional aliases. Merge that metadata
-- into the indexed row while retaining its ID, nutrients and dependency versions.

create or replace function public.register_estimate_food_calculations(p_user uuid, p_estimate_id text, p_date date, p_payload jsonb, p_created_at timestamptz)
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
      direct as (select r from refs where public.calculation_memory_identity_matches(r->>'name',r->'aliases',r->>'content',case when r->>'kind'='meal' then food_name || ' ' || (item->>'name') when r->>'kind'='measurement' then (item->>'name') || ' ' || portion || ' ' || (item->>'assumption') else food_name || ' ' || (item->>'name') || ' ' || coalesce(composition_value::text,'') end)),
      matches as (select r from direct union select refs.r from refs where refs.r->>'kind'='label' and exists(select 1 from direct d where d.r->>'kind'='meal' and public.calculation_memory_identity_matches(refs.r->>'name',refs.r->'aliases',refs.r->>'content',d.r->>'content')))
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
    insert into public.food_calculations as stored (user_id,fingerprint,food_name,aliases,search_terms,portion_description,quantity,unit,composition,nutrients,assumption,source,source_urls,dependency_mode,cache_eligible,created_at)
      values(p_user,signature,food_name,aliases,terms,portion,qty,unit_name,composition_value,item->'nutrients',item->>'assumption',item->>'source',v_source_urls,mode,eligible,p_created_at)
      on conflict (user_id,fingerprint) do update
      set aliases = array(
            select entry.alias
            from unnest(stored.aliases || excluded.aliases) with ordinality as entry(alias, position)
            group by entry.alias order by min(entry.position) limit 20
          ),
          search_terms = array(
            select distinct term from unnest(stored.search_terms || excluded.search_terms) as term order by term
          )
      where not (excluded.aliases <@ stored.aliases and excluded.search_terms <@ stored.search_terms)
      returning calculation_id into calc;
    if calc is null then select c.calculation_id into calc from public.food_calculations c where c.user_id=p_user and c.fingerprint=signature; end if;
    for dependency in select value from jsonb_array_elements(valid_deps) loop
      insert into public.calculation_memory_dependencies values(p_user,calc,(dependency->>'memoryId')::uuid,(dependency->>'version')::integer) on conflict do nothing;
    end loop;
    insert into public.estimate_food_calculations values(p_user,p_estimate_id,p_date,idx,calc) on conflict do nothing;
  end loop;
end;
$$;

commit;
