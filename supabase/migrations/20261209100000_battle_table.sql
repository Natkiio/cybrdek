-- #177 (VTT 1, part of #72): a battle table. The GM makes a scene from one of
-- the campaign's uploaded maps (#62's images, so no new storage), lines a
-- square grid up with it and puts tokens on it. Members watch it live.
-- Who may move what, and hidden tokens, are decided here, not in the browser.

create table public.vtt_scenes (
	id uuid primary key default gen_random_uuid(),
	campaign_id uuid not null references public.campaigns (id) on delete cascade,
	map_id uuid not null references public.campaign_maps (id) on delete cascade,
	name text not null check (char_length(btrim(name)) between 1 and 80),
	-- The grid, in the map's own pixels: the size of one square and where the first line falls.
	grid_size real not null default 70 check (grid_size between 8 and 1024),
	grid_x real not null default 0 check (grid_x >= 0 and grid_x < 1024),
	grid_y real not null default 0 check (grid_y >= 0 and grid_y < 1024),
	active boolean not null default false,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);
create index vtt_scenes_campaign on public.vtt_scenes (campaign_id);
create unique index vtt_one_active_scene on public.vtt_scenes (campaign_id) where active;

create table public.vtt_tokens (
	id uuid primary key default gen_random_uuid(),
	scene_id uuid not null references public.vtt_scenes (id) on delete cascade,
	campaign_id uuid not null references public.campaigns (id) on delete cascade,
	label text not null check (char_length(btrim(label)) between 1 and 40),
	-- The player who may move it (their character's token); null for GM tokens.
	owner_id uuid references auth.users (id) on delete set null,
	character_id text check (character_id is null or char_length(character_id) <= 100),
	x real not null check (x between 0 and 8192), -- the token's centre, in map pixels
	y real not null check (y between 0 and 8192),
	size smallint not null default 1 check (size between 1 and 4), -- squares across
	color text not null default 'red' check (color in ('red', 'white', 'grey', 'dark')), -- the app's palette only
	hidden boolean not null default false,
	revision bigint not null default 1,
	updated_at timestamptz not null default now()
);
create index vtt_tokens_scene on public.vtt_tokens (scene_id);
create index vtt_tokens_campaign on public.vtt_tokens (campaign_id);

-- 60 tokens a scene and 20 scenes a campaign keep it light on a phone and cheap to host.
create function public.vtt_check_scene() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
	if not exists (select 1 from public.campaign_maps m where m.id = new.map_id and m.campaign_id = new.campaign_id) then
		raise exception 'That map is not in this campaign.' using errcode = '23514';
	end if;
	if tg_op = 'INSERT' then
		perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.campaign_id::text, 177));
		if (select count(*) from public.vtt_scenes s where s.campaign_id = new.campaign_id) >= 20 then
			raise exception 'A campaign can have up to 20 battle scenes. Delete one first.' using errcode = '23514';
		end if;
	end if;
	new.updated_at := now();
	return new;
end;
$$;
create trigger vtt_check_scene before insert or update on public.vtt_scenes
for each row execute function public.vtt_check_scene();

-- A token sits on its scene's map, in its campaign; a player-owned token belongs
-- to a player of this campaign, and its character (if any) is theirs. Every
-- change bumps the revision, which is how two live moves notice each other.
create function public.vtt_check_token() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
	map public.campaign_maps;
begin
	select m.* into map from public.vtt_scenes s join public.campaign_maps m on m.id = s.map_id
	where s.id = new.scene_id and s.campaign_id = new.campaign_id;
	if map.id is null then
		raise exception 'That scene is not in this campaign.' using errcode = '23514';
	end if;
	if new.x > map.width or new.y > map.height then
		raise exception 'That token is off the map.' using errcode = '23514';
	end if;
	-- Who it belongs to is checked when that is set, so a character leaving the
	-- campaign later doesn't freeze its token: the GM can still move or remove it.
	if tg_op = 'UPDATE' and new.owner_id is not distinct from old.owner_id
		and new.character_id is not distinct from old.character_id then
		null;
	elsif new.owner_id is not null and not exists (select 1 from public.campaign_members m
		where m.campaign_id = new.campaign_id and m.user_id = new.owner_id and m.role = 'player') then
		raise exception 'A token can only belong to a player in this campaign.' using errcode = '23514';
	end if;
	if (tg_op = 'INSERT' or new.character_id is distinct from old.character_id or new.owner_id is distinct from old.owner_id)
		and new.character_id is not null and not exists (select 1 from public.characters c
		where c.user_id = new.owner_id and c.id = new.character_id and c.campaign_id = new.campaign_id and c.deleted_at is null) then
		raise exception 'That character is not in this campaign.' using errcode = '23514';
	end if;
	if tg_op = 'INSERT' then
		perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.scene_id::text, 177));
		if (select count(*) from public.vtt_tokens t where t.scene_id = new.scene_id) >= 60 then
			raise exception 'A scene can have up to 60 tokens.' using errcode = '23514';
		end if;
		new.revision := 1;
	else
		new.revision := old.revision + 1;
	end if;
	new.updated_at := now();
	return new;
end;
$$;
create trigger vtt_check_token before insert or update on public.vtt_tokens
for each row execute function public.vtt_check_token();

alter table public.vtt_scenes enable row level security;
alter table public.vtt_tokens enable row level security;

create policy "Members see the battle scenes" on public.vtt_scenes for select to authenticated
	using ((select public.is_campaign_member(campaign_id)));
create policy "The GM makes battle scenes" on public.vtt_scenes for insert to authenticated
	with check ((select public.is_campaign_gm(campaign_id)) and not active);
create policy "The GM changes battle scenes" on public.vtt_scenes for update to authenticated
	using ((select public.is_campaign_gm(campaign_id))) with check ((select public.is_campaign_gm(campaign_id)));
create policy "The GM removes battle scenes" on public.vtt_scenes for delete to authenticated
	using ((select public.is_campaign_gm(campaign_id)));

-- Hidden tokens never leave the database for players, Realtime included.
create policy "Members see the tokens they may see" on public.vtt_tokens for select to authenticated
	using ((select public.is_campaign_gm(campaign_id)) or ((select public.is_campaign_member(campaign_id)) and not hidden));
create policy "The GM places tokens" on public.vtt_tokens for insert to authenticated
	with check ((select public.is_campaign_gm(campaign_id)));
create policy "The GM changes tokens" on public.vtt_tokens for update to authenticated
	using ((select public.is_campaign_gm(campaign_id))) with check ((select public.is_campaign_gm(campaign_id)));
create policy "The GM removes tokens" on public.vtt_tokens for delete to authenticated
	using ((select public.is_campaign_gm(campaign_id)));

revoke all on public.vtt_scenes, public.vtt_tokens from public, anon, authenticated;
grant select, delete on public.vtt_scenes, public.vtt_tokens to authenticated;
grant insert (campaign_id, map_id, name, grid_size, grid_x, grid_y) on public.vtt_scenes to authenticated;
grant update (name, grid_size, grid_x, grid_y) on public.vtt_scenes to authenticated;
grant insert (scene_id, campaign_id, label, owner_id, character_id, x, y, size, color, hidden) on public.vtt_tokens to authenticated;
-- Position only moves through vtt_move_token, which checks the revision.
grant update (label, owner_id, character_id, size, color, hidden) on public.vtt_tokens to authenticated;

-- Put a scene on the table (or clear the table with null): two row changes, one call.
create function public.vtt_set_active_scene(campaign uuid, scene uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
	if not public.is_campaign_gm(campaign) then
		raise exception 'Only the GM can choose the battle scene.' using errcode = '42501';
	end if;
	if scene is not null and not exists (select 1 from public.vtt_scenes s where s.id = scene and s.campaign_id = campaign) then
		raise exception 'That scene is not in this campaign.' using errcode = '42501';
	end if;
	update public.vtt_scenes set active = false where campaign_id = campaign and active and id is distinct from scene;
	update public.vtt_scenes set active = true where id = scene and not active;
end;
$$;

-- Move a token. The GM moves any token; a player moves only their own, and
-- only while it's on the table and not hidden. `seen` is the revision the
-- mover last saw: if someone else moved it since, nothing changes (P0010) and
-- the mover's screen refetches. Returns the new revision.
create function public.vtt_move_token(token uuid, x real, y real, seen bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
	t public.vtt_tokens;
	new_revision bigint;
begin
	select * into t from public.vtt_tokens where id = token for update;
	-- coalesce: a GM token has no owner, and "null = me" must count as no.
	if t.id is null or not coalesce(public.is_campaign_gm(t.campaign_id) or (
		t.owner_id = auth.uid() and not t.hidden and public.is_campaign_member(t.campaign_id)
		and exists (select 1 from public.vtt_scenes s where s.id = t.scene_id and s.active)), false) then
		raise exception 'You can''t move that token.' using errcode = '42501';
	end if;
	if seen is distinct from t.revision then
		raise exception 'Someone else moved that token.' using errcode = 'P0010';
	end if;
	update public.vtt_tokens set x = vtt_move_token.x, y = vtt_move_token.y where id = token returning revision into new_revision;
	return new_revision;
end;
$$;

revoke all on function public.vtt_check_scene(), public.vtt_check_token(),
	public.vtt_set_active_scene(uuid, uuid), public.vtt_move_token(uuid, real, real, bigint)
from public, anon, authenticated;
grant execute on function public.vtt_set_active_scene(uuid, uuid), public.vtt_move_token(uuid, real, real, bigint) to authenticated;

-- Realtime carries only a per-campaign tick; watchers refetch through RLS.
-- The token and scene tables stay out of the publication: Realtime checks
-- an UPDATE against the new row only (so a player never hears that a token
-- was hidden) and doesn't apply RLS to DELETE (which would leak hidden ids).
-- The key is a random id, not the campaign: when a campaign is deleted its
-- DELETE event (sent without RLS, key columns only) carries nothing private.
create table public.vtt_table_signals (
	id uuid primary key default gen_random_uuid(),
	campaign_id uuid not null unique references public.campaigns (id) on delete cascade,
	revision bigint not null default 1,
	changed_at timestamptz not null default now()
);
alter table public.vtt_table_signals enable row level security;
create policy "Members hear their battle table" on public.vtt_table_signals for select to authenticated
	using ((select public.is_campaign_member(campaign_id)));
revoke all on public.vtt_table_signals from public, anon, authenticated;
grant select on public.vtt_table_signals to authenticated;

create function public.vtt_tick() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
	campaign uuid := coalesce(new.campaign_id, old.campaign_id);
begin
	-- Skip when the campaign itself is being deleted (the cascade got here).
	insert into public.vtt_table_signals as s (campaign_id)
	select campaign where exists (select 1 from public.campaigns c where c.id = campaign)
	on conflict (campaign_id) do update set revision = s.revision + 1, changed_at = now();
	return null;
end;
$$;
create trigger vtt_tick_tokens after insert or update or delete on public.vtt_tokens
for each row execute function public.vtt_tick();
create trigger vtt_tick_scenes after insert or update or delete on public.vtt_scenes
for each row execute function public.vtt_tick();
revoke all on function public.vtt_tick() from public, anon, authenticated;

do $$ begin
	if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
		alter publication supabase_realtime add table public.vtt_table_signals;
	end if;
end $$;
