-- #179 (VTT 3, part of #72): fog of war on the battle table. With fog on, a
-- scene shows players only the areas the GM has revealed (rectangles in map
-- pixels). Tokens outside them are withheld by RLS, so they never reach a
-- player's browser or Realtime. Each player always sees their own token.
--
-- Players also read only the scene on the table: a scene the GM is still
-- preparing (its name, tokens and reveals) stays with the GM.
--
-- The map image itself is not redacted: campaign maps are already shared with
-- members on the campaign map page, so the fog covers it on screen only.

alter table public.vtt_scenes add column fog boolean not null default false;
grant update (fog) on public.vtt_scenes to authenticated; -- the update policy is GM-only

create table public.vtt_reveals (
	id uuid primary key default gen_random_uuid(),
	scene_id uuid not null references public.vtt_scenes (id) on delete cascade,
	campaign_id uuid not null references public.campaigns (id) on delete cascade,
	x real not null check (x between 0 and 8192),
	y real not null check (y between 0 and 8192),
	w real not null check (w > 0 and w <= 8192),
	h real not null check (h > 0 and h <= 8192),
	created_at timestamptz not null default now()
);
create index vtt_reveals_scene on public.vtt_reveals (scene_id);

-- 100 revealed areas a scene; the scene must be in the same campaign.
create function public.vtt_check_reveal() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
	if not exists (select 1 from public.vtt_scenes s where s.id = new.scene_id and s.campaign_id = new.campaign_id) then
		raise exception 'That scene is not in this campaign.' using errcode = '23514';
	end if;
	perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.scene_id::text, 179));
	if (select count(*) from public.vtt_reveals r where r.scene_id = new.scene_id) >= 100 then
		raise exception 'A scene can have up to 100 revealed areas. Merge some first.' using errcode = '23514';
	end if;
	return new;
end;
$$;
create trigger vtt_check_reveal before insert on public.vtt_reveals
for each row execute function public.vtt_check_reveal();

alter table public.vtt_reveals enable row level security;
-- Members on the table's scene only; the GM on any scene.
create function public.vtt_scene_on_table(scene uuid) returns boolean
language sql stable security definer set search_path = '' as $$
	select exists (select 1 from public.vtt_scenes s
		where s.id = scene and s.active and public.is_campaign_member(s.campaign_id));
$$;
create policy "Members see what is revealed" on public.vtt_reveals for select to authenticated
	using ((select public.is_campaign_gm(campaign_id)) or public.vtt_scene_on_table(scene_id));
create policy "The GM reveals areas" on public.vtt_reveals for insert to authenticated
	with check ((select public.is_campaign_gm(campaign_id)));
create policy "The GM covers areas again" on public.vtt_reveals for delete to authenticated
	using ((select public.is_campaign_gm(campaign_id)));
revoke all on public.vtt_reveals from public, anon, authenticated;
grant select, delete on public.vtt_reveals to authenticated;
grant insert (scene_id, campaign_id, x, y, w, h) on public.vtt_reveals to authenticated;

-- Whether a player may see a token at this point: a member, on the scene that
-- is on the table, and it's their own token, or there's no fog, or the point
-- is inside a revealed area (a token counts by its centre).
create function public.vtt_player_sees(scene uuid, owner uuid, px real, py real) returns boolean
language sql stable security definer set search_path = '' as $$
	select coalesce((
		select owner = auth.uid() or not s.fog or exists (
			select 1 from public.vtt_reveals r
			where r.scene_id = s.id and px between r.x and r.x + r.w and py between r.y and r.y + r.h)
		from public.vtt_scenes s
		where s.id = scene and s.active and public.is_campaign_member(s.campaign_id)
	), false);
$$;
revoke all on function public.vtt_player_sees(uuid, uuid, real, real), public.vtt_scene_on_table(uuid), public.vtt_check_reveal()
	from public, anon, authenticated;
grant execute on function public.vtt_player_sees(uuid, uuid, real, real), public.vtt_scene_on_table(uuid) to authenticated;

drop policy "Members see the tokens they may see" on public.vtt_tokens;
create policy "Members see the tokens they may see" on public.vtt_tokens for select to authenticated
	using ((select public.is_campaign_gm(campaign_id))
		or (not hidden and public.vtt_player_sees(scene_id, owner_id, x, y)));

-- Players read only the scene on the table; the GM reads the ones being prepared too.
drop policy "Members see the battle scenes" on public.vtt_scenes;
create policy "Members see the scene on the table" on public.vtt_scenes for select to authenticated
	using ((select public.is_campaign_gm(campaign_id)) or (active and (select public.is_campaign_member(campaign_id))));

-- Revealing or covering an area changes what players see: tell them to refetch.
create trigger vtt_tick_reveals after insert or delete on public.vtt_reveals
for each row execute function public.vtt_tick();
