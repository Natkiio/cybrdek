-- #84: account-owned journals. A campaign GM sees only entries explicitly
-- shared with that campaign; players never gain access to each other's notes.
create table public.journal_entries (
	id uuid primary key default gen_random_uuid(),
	owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
	title text not null check (char_length(btrim(title)) between 1 and 120),
	body text not null default '' check (char_length(body) <= 20000),
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	campaign_id uuid references public.campaigns (id) on delete set null,
	shared_with_gm boolean not null default false
);

create index journal_entries_owner_newest on public.journal_entries (owner, created_at desc);
create index journal_entries_shared_campaign on public.journal_entries (campaign_id)
	where shared_with_gm;

create function public.touch_journal_entry() returns trigger
language plpgsql set search_path = '' as $$
begin
	new.updated_at := now();
	return new;
end;
$$;
revoke all on function public.touch_journal_entry() from public, anon, authenticated;
create trigger journal_entries_updated_at before update on public.journal_entries
	for each row execute function public.touch_journal_entry();

alter table public.journal_entries enable row level security;
create policy "Owners and invited campaign GMs read journals" on public.journal_entries
	for select to authenticated using (
		owner = (select auth.uid())
		or (shared_with_gm and campaign_id is not null and (select public.is_campaign_gm(campaign_id)))
	);
-- Sharing needs membership of that campaign, so nobody can push notes onto
-- the GM of a campaign they aren't in. Unshared entries may name any campaign.
create policy "Owners create journals" on public.journal_entries
	for insert to authenticated with check (
		owner = (select auth.uid())
		and (not shared_with_gm or (select public.is_campaign_member(campaign_id)))
	);
create policy "Owners edit journals" on public.journal_entries
	for update to authenticated using (owner = (select auth.uid()))
	with check (
		owner = (select auth.uid())
		and (not shared_with_gm or (select public.is_campaign_member(campaign_id)))
	);
create policy "Owners remove journals" on public.journal_entries
	for delete to authenticated using (owner = (select auth.uid()));

revoke all on public.journal_entries from public, anon, authenticated;
grant select, delete on public.journal_entries to authenticated;
grant insert (id, title, body, campaign_id, shared_with_gm) on public.journal_entries to authenticated;
grant update (title, body, campaign_id, shared_with_gm) on public.journal_entries to authenticated;
