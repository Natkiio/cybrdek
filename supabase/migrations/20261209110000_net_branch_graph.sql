-- #173: keep floor IDs and reveal state stable while giving each Architecture a directed graph.
create function public.net_linear_graph(snapshot jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare f jsonb; previous_id text; edges jsonb := '[]'::jsonb; entrance text;
begin
 if snapshot ? 'entranceId' or snapshot ? 'connections' then return snapshot; end if;
 if jsonb_typeof(snapshot->'floors') is distinct from 'array' then return snapshot; end if;
 for f in select value from jsonb_array_elements(snapshot->'floors') loop
  if previous_id is null then entrance := f->>'id';
  else edges := edges || jsonb_build_array(jsonb_build_object('from', previous_id, 'to', f->>'id')); end if;
  previous_id := f->>'id';
 end loop;
 return snapshot || jsonb_build_object('entranceId', entrance, 'connections', edges);
end;
$$;

create function public.validate_net_graph(snapshot jsonb) returns void
language plpgsql set search_path = '' as $$
declare ids text[]; entrance text; edge jsonb; seen text[] := '{}'; from_id text; to_id text;
begin
 perform public.validate_net_architecture(snapshot);
 if not snapshot ? 'entranceId' or not snapshot ? 'connections'
  or jsonb_typeof(snapshot->'connections') is distinct from 'array' then
  raise exception 'Entrance and connections required' using errcode = '23514';
 end if;
 select coalesce(array_agg(value->>'id'), '{}') into ids from jsonb_array_elements(snapshot->'floors');
 if cardinality(ids) = 0 then
  if snapshot->'entranceId' <> 'null'::jsonb or jsonb_array_length(snapshot->'connections') <> 0 then
   raise exception 'Empty Architecture cannot have an entrance or connections' using errcode = '23514';
  end if;
  return;
 end if;
 if jsonb_typeof(snapshot->'entranceId') is distinct from 'string' then
  raise exception 'One entrance required' using errcode = '23514';
 end if;
 entrance := snapshot->>'entranceId';
 if not entrance = any(ids) then raise exception 'Unknown entrance' using errcode = '23514'; end if;
 if jsonb_array_length(snapshot->'connections') > 200 then
  raise exception 'Too many connections' using errcode = '23514';
 end if;
 for edge in select value from jsonb_array_elements(snapshot->'connections') loop
  if jsonb_typeof(edge) is distinct from 'object'
   or jsonb_typeof(edge->'from') is distinct from 'string'
   or jsonb_typeof(edge->'to') is distinct from 'string' then
   raise exception 'Invalid connection' using errcode = '23514';
  end if;
  from_id := edge->>'from'; to_id := edge->>'to';
  if not from_id = any(ids) or not to_id = any(ids) or from_id = to_id
   or jsonb_build_array(from_id, to_id)::text = any(seen) then
   raise exception 'Invalid or duplicate connection' using errcode = '23514';
  end if;
  seen := array_append(seen, jsonb_build_array(from_id, to_id)::text);
 end loop;
 if exists (
  select 1 from jsonb_array_elements(snapshot->'connections') e
  group by e.value->>'from' having count(*) > 2
 ) then raise exception 'At most two exits per floor' using errcode = '23514'; end if;
 if exists (select 1 from jsonb_array_elements(snapshot->'connections') e where e.value->>'to' = entrance) then
  raise exception 'Entrance cannot have an incoming connection' using errcode = '23514';
 end if;
 -- Transitive closure has at most 100 x 100 pairs, including for heavily merging DAGs.
 if exists (
  with recursive walk(origin, node) as (
   select e.value->>'from', e.value->>'to' from jsonb_array_elements(snapshot->'connections') e
   union
   select w.origin, e.value->>'to' from walk w
   cross join lateral jsonb_array_elements(snapshot->'connections') e
   where e.value->>'from' = w.node
  ) select 1 from walk where origin = node
 ) then raise exception 'Connections cannot form a cycle' using errcode = '23514'; end if;
 if (select count(distinct node) from (
  with recursive reached(node) as (
   select entrance
   union
   select e.value->>'to' from reached r cross join lateral jsonb_array_elements(snapshot->'connections') e
   where e.value->>'from' = r.node
  ) select node from reached
 ) reachable) <> cardinality(ids) then
  raise exception 'Every floor must be reachable from the entrance' using errcode = '23514';
 end if;
end;
$$;

create function public.net_graph_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
 if tg_op = 'UPDATE' and not new.state ? 'entranceId' and not new.state ? 'connections'
  and old.state <> public.net_linear_graph(old.state - 'entranceId' - 'connections') then
  raise exception 'Refresh the branch graph before editing' using errcode = '40001';
 end if;
 new.state := public.net_linear_graph(new.state);
 perform public.validate_net_graph(new.state);
 return new;
end;
$$;

-- Backfill directly: no revision bump, signal, reveal change, or live-run movement.
update public.net_architectures set state = public.net_linear_graph(state)
where not state ? 'entranceId' and not state ? 'connections';
create trigger net_graph_guard before insert or update of state on public.net_architectures
for each row execute function public.net_graph_guard();
revoke all on function public.net_linear_graph(jsonb), public.validate_net_graph(jsonb), public.net_graph_guard()
from public, anon, authenticated;
