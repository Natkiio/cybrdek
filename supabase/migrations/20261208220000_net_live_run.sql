-- #172: one shared linear run per campaign. The runner's own cloud sheet is
-- the source of position and turn state; members receive only this projection.
create table public.net_live_runs (
  campaign_id uuid primary key references public.campaigns(id) on delete cascade,
  architecture_id uuid not null references public.net_architectures(id) on delete cascade,
  runner_user_id uuid not null,
  character_id text not null,
  started_at timestamptz not null default now(),
  foreign key (runner_user_id, character_id) references public.characters(user_id, id) on delete cascade
);
alter table public.net_live_runs enable row level security;
revoke all on public.net_live_runs from public, anon, authenticated;

-- Realtime carries only a revision. The sheet and Architecture never appear
-- in the signal payload; clients refetch the redacted projection.
create table public.net_live_run_updates (
  campaign_id uuid primary key references public.campaigns(id) on delete cascade,
  revision bigint not null default 1
);
alter table public.net_live_run_updates enable row level security;
revoke all on public.net_live_run_updates from public, anon, authenticated;
grant select on public.net_live_run_updates to authenticated;
create policy "Members receive live NET signals" on public.net_live_run_updates
  for select to authenticated using (public.is_campaign_member(campaign_id));

create function public.tick_net_live_run(campaign uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.net_live_run_updates(campaign_id) values(campaign)
  on conflict(campaign_id) do update set revision = public.net_live_run_updates.revision + 1;
$$;

create function public.start_net_live_run(campaign uuid, architecture uuid, runner uuid, character_id text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_campaign_gm(campaign) then
    raise exception 'Only the campaign GM can start a shared run' using errcode = '42501';
  end if;
  if not exists (select 1 from public.net_architectures a where a.id = architecture
    and a.campaign_id = campaign and exists (
      select 1 from jsonb_array_elements(a.state->'floors') f where f->'revealed' = 'true'::jsonb
    )) then
    raise exception 'Choose an Architecture with a revealed floor' using errcode = '23514';
  end if;
  if not exists (select 1 from public.characters c join public.campaign_members m
      on m.campaign_id = c.campaign_id and m.user_id = c.user_id and m.role = 'player'
    where c.user_id = runner and c.id = character_id and c.campaign_id = campaign
      and c.deleted_at is null and c.data #>> '{extra,role}' = 'netrunner') then
    raise exception 'Choose a player character in this campaign' using errcode = '23514';
  end if;
  insert into public.net_live_runs(campaign_id, architecture_id, runner_user_id, character_id)
  values(campaign, architecture, runner, character_id)
  on conflict(campaign_id) do update set architecture_id = excluded.architecture_id,
    runner_user_id = excluded.runner_user_id, character_id = excluded.character_id, started_at = now();
  perform public.tick_net_live_run(campaign);
end;
$$;

create function public.end_net_live_run(campaign uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_campaign_gm(campaign) then
    raise exception 'Only the campaign GM can end a shared run' using errcode = '42501';
  end if;
  delete from public.net_live_runs where campaign_id = campaign;
  perform public.tick_net_live_run(campaign);
end;
$$;

-- A character save that changes the run pings listeners. The owner's existing
-- character RLS/save rules authorize that change; this trigger publishes no data.
create function public.signal_net_run_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.data #> '{extra,netRun}' is distinct from old.data #> '{extra,netRun}'
    and exists (select 1 from public.net_live_runs r where r.campaign_id = new.campaign_id
      and r.runner_user_id = new.user_id and r.character_id = new.id) then
    perform public.tick_net_live_run(new.campaign_id);
  end if;
  return new;
end;
$$;
create trigger signal_net_run_change after update of data on public.characters
  for each row execute function public.signal_net_run_change();

-- Explicit allowlist for every floor and entry, even for the GM's table view.
-- The GM can still open the separate Architecture editor for private details.
create function public.net_live_run_view(campaign uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  live public.net_live_runs;
  arch public.net_architectures;
  sheet public.characters;
  f jsonb; e jsonb; floors jsonb := '[]'::jsonb; entries jsonb;
  run jsonb; floor_id text; position_label text; spent integer := 0; is_gm boolean; jacked boolean := false;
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
  ));
end;
$$;

revoke all on function public.tick_net_live_run(uuid), public.signal_net_run_change(),
  public.start_net_live_run(uuid,uuid,uuid,text), public.end_net_live_run(uuid),
  public.net_live_run_view(uuid) from public, anon, authenticated;
grant execute on function public.start_net_live_run(uuid,uuid,uuid,text),
  public.end_net_live_run(uuid), public.net_live_run_view(uuid) to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'net_live_run_updates') then
    alter publication supabase_realtime add table public.net_live_run_updates;
  end if;
end $$;
