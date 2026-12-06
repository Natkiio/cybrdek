-- #78: Private, GM-authored quick sheets. A campaign link is organizational only.
create table public.gm_npcs (
	id uuid primary key default gen_random_uuid(),
	owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
	campaign_id uuid references public.campaigns (id) on delete set null,
	name text not null check (char_length(btrim(name)) between 1 and 60),
	role text not null default '' check (char_length(role) <= 120),
	notes text not null default '' check (char_length(notes) <= 4000),
	ref integer not null check (ref between 0 and 20),
	hp integer not null check (hp between 1 and 200),
	sp_head integer not null check (sp_head between 0 and 30),
	sp_body integer not null check (sp_body between 0 and 30),
	weapons text not null default '' check (char_length(weapons) <= 1000),
	skills text not null default '' check (char_length(skills) <= 1000),
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);

create index gm_npcs_owner_updated on public.gm_npcs (owner_id, updated_at desc);
alter table public.gm_npcs enable row level security;
create policy "Owners read NPC sheets" on public.gm_npcs for select to authenticated
	using (owner_id = (select auth.uid()));
create policy "Owners create NPC sheets" on public.gm_npcs for insert to authenticated
	with check (owner_id = (select auth.uid()));
create policy "Owners edit NPC sheets" on public.gm_npcs for update to authenticated
	using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "Owners delete NPC sheets" on public.gm_npcs for delete to authenticated
	using (owner_id = (select auth.uid()));

revoke all on public.gm_npcs from public, anon, authenticated;
grant select, delete on public.gm_npcs to authenticated;
grant insert (name, campaign_id, role, notes, ref, hp, sp_head, sp_body, weapons, skills) on public.gm_npcs to authenticated;
grant update (name, campaign_id, role, notes, ref, hp, sp_head, sp_body, weapons, skills, updated_at) on public.gm_npcs to authenticated;
