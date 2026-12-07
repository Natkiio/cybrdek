-- #83: short GM-written session recaps that build a campaign timeline.
-- Every member of the campaign reads them; only its GMs write them.
create table public.campaign_recaps (
	id uuid primary key default gen_random_uuid(),
	campaign_id uuid not null references public.campaigns (id) on delete cascade,
	-- Kept as history if the author's account goes: the campaign owns the recap.
	author uuid default auth.uid() references auth.users (id) on delete set null,
	session_date date not null default current_date,
	title text not null check (char_length(btrim(title)) between 1 and 120),
	body text not null default '' check (char_length(body) <= 4000),
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);

create index campaign_recaps_timeline on public.campaign_recaps (campaign_id, session_date, created_at);

create function public.touch_campaign_recap() returns trigger
language plpgsql set search_path = '' as $$
begin
	new.updated_at := now();
	return new;
end;
$$;
revoke all on function public.touch_campaign_recap() from public, anon, authenticated;
create trigger campaign_recaps_updated_at before update on public.campaign_recaps
	for each row execute function public.touch_campaign_recap();

alter table public.campaign_recaps enable row level security;
create policy "Campaign members read recaps" on public.campaign_recaps
	for select to authenticated using ((select public.is_campaign_member(campaign_id)));
create policy "Campaign GMs write recaps" on public.campaign_recaps
	for insert to authenticated with check (
		author = (select auth.uid()) and (select public.is_campaign_gm(campaign_id))
	);
create policy "Campaign GMs edit recaps" on public.campaign_recaps
	for update to authenticated using ((select public.is_campaign_gm(campaign_id)))
	with check ((select public.is_campaign_gm(campaign_id)));
create policy "Campaign GMs remove recaps" on public.campaign_recaps
	for delete to authenticated using ((select public.is_campaign_gm(campaign_id)));

-- No anon access at all, and no column that moves a recap or changes its author.
revoke all on public.campaign_recaps from public, anon, authenticated;
grant select, delete on public.campaign_recaps to authenticated;
grant insert (id, campaign_id, session_date, title, body) on public.campaign_recaps to authenticated;
grant update (session_date, title, body) on public.campaign_recaps to authenticated;
