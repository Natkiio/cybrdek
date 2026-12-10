-- #174: expose only links between revealed floors and guard saved fork moves.
create function public.net_is_linear(snapshot jsonb) returns boolean
language sql immutable set search_path = '' as $$
 select snapshot->'entranceId' = baseline->'entranceId'
   and (snapshot->'connections') @> (baseline->'connections')
   and (baseline->'connections') @> (snapshot->'connections')
   and not exists (select 1 from jsonb_array_elements(snapshot->'floors') f where f->'exitLocked' = 'true')
 from (select public.net_linear_graph(snapshot - 'entranceId' - 'connections') as baseline) b;
$$;

create function public.net_revealed_graph(snapshot jsonb) returns jsonb
language sql immutable set search_path = '' as $$
 with visible as (
  select f->>'id' as id, f->'exitLocked' = 'true' as locked
  from jsonb_array_elements(snapshot->'floors') f where f->'revealed' = 'true'
 )
 select case when public.net_is_linear(snapshot) then '{}'::jsonb else jsonb_build_object(
  'entranceId', (select id from visible where id = snapshot->>'entranceId'),
  'connections', coalesce((select jsonb_agg(jsonb_build_object('from', e->>'from', 'to', e->>'to'))
   from jsonb_array_elements(snapshot->'connections') e
   join visible a on a.id = e->>'from' join visible b on b.id = e->>'to'), '[]'),
  'lockedExits', coalesce((select jsonb_agg(id) from visible where locked), '[]')
 ) end;
$$;

create function public.guard_net_branch_move() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
 next_run jsonb := new.data #> '{extra,netRun}';
 previous_run jsonb;
 graph jsonb;
 destination text := next_run->>'floorId';
 origin text;
 trail jsonb;
 submitted jsonb := nullif(next_run->'branchTrail', 'null');
 expected jsonb;
begin
 if tg_op = 'UPDATE' and new.campaign_id is not distinct from old.campaign_id then
  previous_run := old.data #> '{extra,netRun}';
 end if;
 -- The Architecture has at most 100 floors. Check the cap even on writes
 -- that never reach the graph rules (manual runs and legacy sheets).
 if submitted is not null then
  if jsonb_typeof(submitted) <> 'array' then
   raise exception 'Invalid NET route trail.' using errcode = '23514';
  end if;
  if jsonb_array_length(submitted) not between 1 and 100
   or octet_length(submitted::text) > 64000 or exists (
   select 1 from jsonb_array_elements(submitted) floor_id
   where jsonb_typeof(floor_id) <> 'string' or char_length(btrim(floor_id #>> '{}')) not between 1 and 100
  ) then raise exception 'A NET route trail must have 1 to 100 floor IDs.' using errcode = '23514'; end if;
 end if;
 -- Reassigning a character must not be blocked by a saved run. No route
 -- can be written by this exception: only the assignment changes.
 if tg_op = 'UPDATE' and old.campaign_id is distinct from new.campaign_id
  and next_run is not distinct from (old.data #> '{extra,netRun}') then return new; end if;
 if next_run->'jackedIn' is distinct from 'true'::jsonb or next_run->>'architectureId' is null then
  if submitted is null then return new; end if;
  raise exception 'A NET route trail requires an active Architecture run.' using errcode = '23514';
 end if;
 if previous_run->'jackedIn' = 'true' and previous_run->>'architectureId' = next_run->>'architectureId' then
  origin := previous_run->>'floorId';
 end if;

 select state into graph from public.net_architectures
  where id::text = next_run->>'architectureId' and campaign_id = new.campaign_id
    for share;
 -- Manual and legacy runs can save their position without a trail. If the
 -- GM turns a branch linear, an unrelated sheet edit may retain its prior trail,
 -- but it cannot write a new one outside the graph checks.
 if not found or public.net_is_linear(graph) then
  if submitted is null or (origin = destination and submitted = previous_run->'branchTrail') then return new; end if;
  raise exception 'A NET route trail requires a campaign branch graph.' using errcode = '23514';
 end if;
 graph := public.net_revealed_graph(graph);

 if not public.is_campaign_member(new.campaign_id) then
  raise exception 'Campaign membership required' using errcode = '42501';
 end if;
 if origin is null then
  if destination = graph->>'entranceId' then expected := jsonb_build_array(destination); end if;
 else
  trail := coalesce(nullif(previous_run->'branchTrail', 'null'), jsonb_build_array(origin));
  if origin = destination then
   -- Unrelated sheet updates may keep a position after the GM hides that floor.
   expected := trail;
  elsif destination = trail->>-2 and exists (
   select 1 from jsonb_array_elements(graph->'connections') e
   where e->>'from' = destination and e->>'to' = origin
  ) then expected := trail - (-1);
  elsif not ((graph->'lockedExits') ? origin) and exists (
   select 1 from jsonb_array_elements(graph->'connections') e
   where e->>'from' = origin and e->>'to' = destination
  ) then expected := trail || jsonb_build_array(destination);
  end if;
 end if;
 if expected is not null and (
  submitted = expected or
  (origin = destination and nullif(previous_run->'branchTrail', 'null') is null and submitted is null)
 ) then return new; end if;
 raise exception 'That floor is not reachable. Refresh the Architecture and check for blocked exits.' using errcode = '23514';
end;
$$;

-- An upsert runs BEFORE INSERT even when it takes the UPDATE path. Validate
-- against the row actually written by running after the resolved operation.
create trigger guard_net_branch_move after insert or update of data, campaign_id on public.characters
 for each row execute function public.guard_net_branch_move();

revoke all on function public.net_is_linear(jsonb), public.net_revealed_graph(jsonb),
 public.guard_net_branch_move() from public, anon, authenticated;

create or replace function public.campaign_net_architectures(campaign uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.net_architectures; f jsonb; e jsonb; floors jsonb; entries jsonb;
 result jsonb := '[]'; gm boolean;
begin
 if auth.uid() is null or not public.is_campaign_member(campaign) then
  raise exception 'Campaign membership required' using errcode = '42501';
 end if;
 gm := public.is_campaign_gm(campaign);
 for a in select * from public.net_architectures where campaign_id = campaign order by created_at, id loop
  if gm then
   result := result || jsonb_build_array(a.state || jsonb_build_object('id', a.id, 'revision', a.revision));
  else
   floors := '[]';
   for f in select * from jsonb_array_elements(a.state->'floors') loop
    if f->'revealed' = 'true'::jsonb then
     entries := '[]';
     for e in select * from jsonb_array_elements(f->'entries') loop
      -- Explicit allowlist, including on revealed floors. GM notes never leave.
      entries := entries || jsonb_build_array(jsonb_build_object('id',e->'id','type',e->'type','name',e->'name',
       'refId',e->'refId','playerText',e->'playerText'));
     end loop;
     floors := floors || jsonb_build_array(jsonb_build_object('id',f->'id','label',f->'label','entries',entries));
    end if;
   end loop;
   -- Even the name of an entirely unrevealed Architecture stays private.
   if jsonb_array_length(floors) > 0 then
    result := result || jsonb_build_array(jsonb_build_object('id',a.id,'revision',a.revision,'name',a.state->'name','floors',floors) || public.net_revealed_graph(a.state));
   end if;
  end if;
 end loop;
 return jsonb_build_object('canManage',gm,'architectures',result);
end;
$$;

create or replace function public.net_live_run_view(campaign uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  live public.net_live_runs;
  arch public.net_architectures;
  sheet public.characters;
  f jsonb; e jsonb; floors jsonb := '[]'::jsonb; entries jsonb;
  run jsonb; floor_id text; arrival_from text; position_label text; spent integer := 0; is_gm boolean; jacked boolean := false;
begin
  if auth.uid() is null or not public.is_campaign_member(campaign) then
    raise exception 'Campaign membership required' using errcode = '42501';
  end if;
  select * into live from public.net_live_runs where campaign_id = campaign;
  if not found then return jsonb_build_object('run', null); end if;
  select * into arch from public.net_architectures where id = live.architecture_id and campaign_id = campaign;
  select * into sheet from public.characters where user_id = live.runner_user_id
    and id = live.character_id and campaign_id = campaign and deleted_at is null;
  if arch.id is null or sheet.id is null then return jsonb_build_object('run', null); end if;
  if not exists (select 1 from public.campaign_members m where m.campaign_id = campaign
    and m.user_id = live.runner_user_id and m.role = 'player') then
    return jsonb_build_object('run', null);
  end if;
  is_gm := public.is_campaign_gm(campaign);
  for f in select * from jsonb_array_elements(arch.state->'floors') loop
    if f->'revealed' = 'true'::jsonb then
      entries := '[]'::jsonb;
      for e in select * from jsonb_array_elements(f->'entries') loop
        entries := entries || jsonb_build_array(jsonb_build_object('id', e->'id', 'type', e->'type',
          'name', e->'name', 'refId', e->'refId', 'playerText', e->'playerText'));
      end loop;
      floors := floors || jsonb_build_array(jsonb_build_object('id', f->'id', 'label', f->'label', 'entries', entries));
    end if;
  end loop;
  if jsonb_array_length(floors) = 0 and not is_gm then return jsonb_build_object('run', null); end if;
  run := sheet.data #> '{extra,netRun}';
  if run->'jackedIn' = 'true'::jsonb and run->>'architectureId' = live.architecture_id::text then
    jacked := true;
    floor_id := run->>'floorId';
    if not exists (select 1 from jsonb_array_elements(floors) v where v->>'id' = floor_id) then
      if not is_gm then floor_id := null; end if;
    end if;
    if floor_id is not null then
      select visible_floor.value->>'label' into position_label
        from jsonb_array_elements(arch.state->'floors') visible_floor(value)
        where visible_floor.value->>'id' = floor_id limit 1;
    end if;
    -- The prior step identifies the route at a merge only when both floors
    -- are still revealed and the passage still exists.
    if jsonb_typeof(run->'branchTrail') = 'array' and (run->'branchTrail')->>-1 = floor_id then
      select edge.value->>'from' into arrival_from from jsonb_array_elements(public.net_revealed_graph(arch.state)->'connections') edge
        where edge.value->>'from' = ((run->'branchTrail')->>-2) and edge.value->>'to' = floor_id;
    end if;
    if jsonb_typeof(run->'spent') = 'number' and (run->>'spent') ~ '^\d{1,2}$'
      and (run->>'spent')::integer between 0 and 20 then spent := (run->>'spent')::integer; end if;
  else
    floor_id := null;
  end if;
  return jsonb_build_object('run', jsonb_build_object(
    'architectureId', live.architecture_id, 'architectureName', arch.state->'name',
    'runnerName', left(coalesce(sheet.data->>'name', 'Runner'), 80),
    'isRunner', auth.uid() = live.runner_user_id, 'isGm', is_gm,
    'floorId', floor_id, 'positionLabel', position_label, 'jackedIn', jacked,
    'spent', spent, 'floors', floors
  ) || public.net_revealed_graph(arch.state) ||
    case when arrival_from is null then '{}'::jsonb else jsonb_build_object('arrivalFrom', arrival_from) end);
end;
$$;
