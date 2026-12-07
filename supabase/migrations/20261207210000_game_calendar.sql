-- #82: in-world days are intentionally independent of real-world sessions.
create table public.campaign_calendar (
  campaign_id uuid primary key references public.campaigns(id) on delete cascade,
  current_day integer not null default 1 check (current_day between 1 and 1000000),
  updated_at timestamptz not null default now()
);
create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  day_number integer not null check (day_number between 1 and 1000000),
  title text not null check (char_length(btrim(title)) between 1 and 100),
  note text not null default '' check (char_length(note) <= 1000),
  kind text not null default 'other' check (kind in ('deadline', 'rent', 'healing', 'other')),
  created_at timestamptz not null default now()
);
create index calendar_events_day on public.calendar_events(campaign_id, day_number, id);
create table public.calendar_day_changes (
  id bigint generated always as identity primary key,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  old_day integer not null,
  new_day integer not null,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now()
);

alter table public.campaign_calendar enable row level security;
alter table public.calendar_events enable row level security;
alter table public.calendar_day_changes enable row level security;
create policy "Members read game day" on public.campaign_calendar for select to authenticated
  using ((select public.is_campaign_member(campaign_id)));
create policy "Members read game events" on public.calendar_events for select to authenticated
  using ((select public.is_campaign_member(campaign_id)));
create policy "GM adds game events" on public.calendar_events for insert to authenticated
  with check ((select public.is_campaign_gm(campaign_id)));
create policy "GM edits game events" on public.calendar_events for update to authenticated
  using ((select public.is_campaign_gm(campaign_id))) with check ((select public.is_campaign_gm(campaign_id)));
create policy "GM removes game events" on public.calendar_events for delete to authenticated
  using ((select public.is_campaign_gm(campaign_id)));
create policy "Members read day changes" on public.calendar_day_changes for select to authenticated
  using ((select public.is_campaign_member(campaign_id)));

revoke all on public.campaign_calendar, public.calendar_events, public.calendar_day_changes from public, anon, authenticated;
grant select on public.campaign_calendar, public.calendar_events, public.calendar_day_changes to authenticated;
grant insert (campaign_id, day_number, title, note, kind), update (day_number, title, note, kind), delete on public.calendar_events to authenticated;

-- Serialize day changes and write their audit entry in the same transaction.
create function public.set_game_day(p_campaign uuid, p_day integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare previous integer;
begin
  if not public.is_campaign_gm(p_campaign) then
    raise exception 'Only the campaign GM can change the game day' using errcode = '42501';
  end if;
  if p_day is null or p_day < 1 or p_day > 1000000 then
    raise exception 'Game day is out of range' using errcode = '22023';
  end if;
  -- The campaign row provides a lock even before a calendar row exists.
  perform 1 from public.campaigns where id = p_campaign for update;
  insert into public.campaign_calendar(campaign_id) values (p_campaign) on conflict do nothing;
  select current_day into previous from public.campaign_calendar where campaign_id = p_campaign for update;
  if previous <> p_day then
    update public.campaign_calendar set current_day = p_day, updated_at = now() where campaign_id = p_campaign;
    insert into public.calendar_day_changes(campaign_id, old_day, new_day, changed_by)
      values (p_campaign, previous, p_day, auth.uid());
  end if;
  return p_day;
end;
$$;
revoke all on function public.set_game_day(uuid, integer) from public, anon, authenticated;
grant execute on function public.set_game_day(uuid, integer) to authenticated;
