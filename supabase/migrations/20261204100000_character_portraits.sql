-- #87: private, small portraits. Paths are <owner uuid>/<UTF-8 character id as hex>.
-- Keeping the character id in the path lets storage policies use the same
-- ownership and campaign GM rule as public.characters.
create function public.portrait_character(object_name text)
returns table (owner uuid, character_id text)
language plpgsql stable security definer set search_path = '' as $$
declare
	parts text[] := pg_catalog.string_to_array(object_name, '/');
begin
	if pg_catalog.array_length(parts, 1) <> 2
		or parts[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
		or pg_catalog.length(parts[2]) > 800
		or parts[2] !~ '^([0-9a-f]{2})+$' then
		return;
	end if;
	begin
		owner := parts[1]::uuid;
		character_id := pg_catalog.convert_from(pg_catalog.decode(parts[2], 'hex'), 'UTF8');
	exception when others then
		return;
	end;
	return next;
end;
$$;

create function public.can_read_portrait(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
	select exists (
		select 1 from public.characters c, public.portrait_character(object_name) p
		where c.user_id = p.owner and c.id = p.character_id and c.deleted_at is null
			and (c.user_id = auth.uid() or public.can_gm_read_character(c.campaign_id, c.user_id))
	);
$$;

create function public.can_write_portrait(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
	select exists (
		select 1 from public.characters c, public.portrait_character(object_name) p
		where c.user_id = p.owner and c.id = p.character_id and c.deleted_at is null
			and c.user_id = auth.uid()
	);
$$;

revoke all on function public.portrait_character(text) from public, anon, authenticated;
revoke all on function public.can_read_portrait(text), public.can_write_portrait(text) from public;
grant execute on function public.can_read_portrait(text), public.can_write_portrait(text) to authenticated;

do $$ begin
	if exists (select 1 from pg_catalog.pg_namespace where nspname = 'storage') then
		insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
		values ('character-portraits', 'character-portraits', false, 524288, array['image/webp', 'image/jpeg'])
		on conflict (id) do nothing;
		create policy "Character portrait readers" on storage.objects for select
		to authenticated using (bucket_id = 'character-portraits' and public.can_read_portrait(name));
		create policy "Character owners add portraits" on storage.objects for insert
		to authenticated with check (bucket_id = 'character-portraits' and public.can_write_portrait(name));
		create policy "Character owners replace portraits" on storage.objects for update
		to authenticated using (bucket_id = 'character-portraits' and public.can_write_portrait(name))
		with check (bucket_id = 'character-portraits' and public.can_write_portrait(name));
		create policy "Character owners remove portraits" on storage.objects for delete
		to authenticated using (bucket_id = 'character-portraits' and public.can_write_portrait(name));
	end if;
end $$;
