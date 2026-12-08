-- #85: Sessions belong to a campaign; RSVPs belong to its players.
create table public.campaign_sessions (
	id uuid primary key default gen_random_uuid(),
	campaign_id uuid not null references public.campaigns (id) on delete cascade,
	starts_at timestamptz not null,
	note text not null default '' check (char_length(note) <= 280),
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);
create index campaign_sessions_campaign_start on public.campaign_sessions (campaign_id, starts_at);

create table public.session_rsvps (
	session_id uuid not null references public.campaign_sessions (id) on delete cascade,
	user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
	answer text not null check (answer in ('in', 'maybe', 'out')),
	updated_at timestamptz not null default now(),
	primary key (session_id, user_id)
);
create index session_rsvps_user on public.session_rsvps (user_id);

-- Security definer avoids policy recursion while checking both membership and
-- the session clock. Rechecked for INSERT, UPDATE and DELETE by RLS.
create function public.can_rsvp_to_session(p_session uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
	select p_user = auth.uid() and exists (
		select 1 from public.campaign_sessions s
		join public.campaign_members m on m.campaign_id = s.campaign_id
		where s.id = p_session and s.starts_at > now()
			and m.user_id = p_user and m.role = 'player'
	);
$$;
revoke all on function public.can_rsvp_to_session(uuid, uuid) from public;
grant execute on function public.can_rsvp_to_session(uuid, uuid) to authenticated;

alter table public.campaign_sessions enable row level security;
alter table public.session_rsvps enable row level security;
create policy "Members read sessions" on public.campaign_sessions for select to authenticated
	using ((select public.is_campaign_member(campaign_id)));
create policy "Campaign GM schedules sessions" on public.campaign_sessions for insert to authenticated
	with check ((select public.is_campaign_gm(campaign_id)));
create policy "Campaign GM edits sessions" on public.campaign_sessions for update to authenticated
	using ((select public.is_campaign_gm(campaign_id)))
	with check ((select public.is_campaign_gm(campaign_id)));
create policy "Campaign GM cancels sessions" on public.campaign_sessions for delete to authenticated
	using ((select public.is_campaign_gm(campaign_id)));

create policy "Members read session answers" on public.session_rsvps for select to authenticated
	using (exists (select 1 from public.campaign_sessions s
		where s.id = session_id and (select public.is_campaign_member(s.campaign_id))));
create policy "Players answer before start" on public.session_rsvps for insert to authenticated
	with check (public.can_rsvp_to_session(session_id, user_id));
create policy "Players change their answer before start" on public.session_rsvps for update to authenticated
	using (public.can_rsvp_to_session(session_id, user_id))
	with check (public.can_rsvp_to_session(session_id, user_id));
create policy "Players clear their answer before start" on public.session_rsvps for delete to authenticated
	using (public.can_rsvp_to_session(session_id, user_id));

revoke all on public.campaign_sessions, public.session_rsvps from public, anon, authenticated;
grant select, delete on public.campaign_sessions to authenticated;
grant insert (campaign_id, starts_at, note) on public.campaign_sessions to authenticated;
grant update (starts_at, note, updated_at) on public.campaign_sessions to authenticated;
grant select, delete on public.session_rsvps to authenticated;
grant insert (session_id, answer) on public.session_rsvps to authenticated;
grant update (answer, updated_at) on public.session_rsvps to authenticated;
