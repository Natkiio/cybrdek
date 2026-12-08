-- #82: a GM-chosen in-game date, independent of sessions and device time.
create table public.campaign_calendar (
	campaign_id uuid primary key references public.campaigns(id) on delete cascade,
	start_date date not null check (start_date between '0001-01-01'::date and '9999-12-31'::date),
	game_date date not null check (game_date between '0001-01-01'::date and '9999-12-31'::date),
	updated_at timestamptz not null default now(),
	constraint game_date_not_before_start check (game_date >= start_date)
);
create table public.calendar_events (
	id uuid primary key default gen_random_uuid(),
	campaign_id uuid not null references public.campaigns(id) on delete cascade,
	event_date date not null check (event_date between '0001-01-01'::date and '9999-12-31'::date),
	title text not null check (char_length(btrim(title)) between 1 and 100),
	note text not null default '' check (char_length(note) <= 1000),
	kind text not null default 'other' check (kind in ('deadline', 'rent', 'healing', 'other')),
	created_at timestamptz not null default now()
);
create index calendar_events_date on public.calendar_events(campaign_id, event_date, id);
create table public.calendar_date_changes (
	id bigint generated always as identity primary key,
	campaign_id uuid not null references public.campaigns(id) on delete cascade,
	old_date date,
	new_date date not null,
	changed_by uuid references auth.users(id) on delete set null,
	changed_at timestamptz not null default now()
);

alter table public.campaign_calendar enable row level security;
alter table public.calendar_events enable row level security;
alter table public.calendar_date_changes enable row level security;
create policy "Members read game date" on public.campaign_calendar for select to authenticated
	using ((select public.is_campaign_member(campaign_id)));
create policy "Members read game events" on public.calendar_events for select to authenticated
	using ((select public.is_campaign_member(campaign_id)));
create policy "GM adds game events" on public.calendar_events for insert to authenticated
	with check ((select public.is_campaign_gm(campaign_id)));
create policy "GM edits game events" on public.calendar_events for update to authenticated
	using ((select public.is_campaign_gm(campaign_id))) with check ((select public.is_campaign_gm(campaign_id)));
create policy "GM removes game events" on public.calendar_events for delete to authenticated
	using ((select public.is_campaign_gm(campaign_id)));
create policy "Members read date changes" on public.calendar_date_changes for select to authenticated
	using ((select public.is_campaign_member(campaign_id)));

revoke all on public.campaign_calendar, public.calendar_events, public.calendar_date_changes from public, anon, authenticated;
grant select on public.campaign_calendar, public.calendar_events, public.calendar_date_changes to authenticated;
grant insert (campaign_id, event_date, title, note, kind), update (event_date, title, note, kind), delete on public.calendar_events to authenticated;

-- Lock the campaign before first setup, then update the date and audit atomically.
create function public.set_game_date(p_campaign uuid, p_date date) returns date
language plpgsql security definer set search_path = '' as $$
declare previous date; anchor date;
begin
	if not public.is_campaign_gm(p_campaign) then
		raise exception 'Only the campaign GM can change the game date' using errcode = '42501';
	end if;
	if p_date is null or p_date < '0001-01-01'::date or p_date > '9999-12-31'::date then
		raise exception 'Game date is out of range' using errcode = '22023';
	end if;
	perform 1 from public.campaigns where id = p_campaign for update;
	select start_date, game_date into anchor, previous from public.campaign_calendar
		where campaign_id = p_campaign for update;
	if not found then
		insert into public.campaign_calendar(campaign_id, start_date, game_date)
			values (p_campaign, p_date, p_date);
		insert into public.calendar_date_changes(campaign_id, old_date, new_date, changed_by)
			values (p_campaign, null, p_date, auth.uid());
	elsif p_date < anchor then
		raise exception 'Game date cannot precede the campaign start date' using errcode = '22023';
	elsif previous <> p_date then
		update public.campaign_calendar set game_date = p_date, updated_at = now() where campaign_id = p_campaign;
		insert into public.calendar_date_changes(campaign_id, old_date, new_date, changed_by)
			values (p_campaign, previous, p_date, auth.uid());
	end if;
	return p_date;
end;
$$;
revoke all on function public.set_game_date(uuid, date) from public, anon, authenticated;
grant execute on function public.set_game_date(uuid, date) to authenticated;
