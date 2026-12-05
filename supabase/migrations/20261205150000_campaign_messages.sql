-- #73: private GM transmissions. An optional image is uploaded first, then
-- the row is published to Realtime, so recipients never see a half-ready image.
create table public.campaign_messages (
	id uuid primary key default gen_random_uuid(),
	campaign_id uuid not null references public.campaigns (id) on delete cascade,
	sender uuid not null default auth.uid() references auth.users (id) on delete cascade,
	recipient uuid not null references auth.users (id) on delete cascade,
	from_label text not null check (char_length(btrim(from_label)) between 1 and 60),
	body text not null check (char_length(btrim(body)) between 1 and 5000),
	image_path text,
	created_at timestamptz not null default now(),
	read_at timestamptz,
	constraint message_image_path check (image_path is null or image_path = campaign_id::text || '/' || id::text)
);
create index campaign_messages_recipient_newest on public.campaign_messages (recipient, created_at desc);
create index campaign_messages_campaign_newest on public.campaign_messages (campaign_id, created_at desc);

alter table public.campaign_messages enable row level security;
create policy "Recipient and campaign GM read messages" on public.campaign_messages for select
	to authenticated using (recipient = (select auth.uid()) or (select public.is_campaign_gm(campaign_id)));
create policy "Campaign GM sends to a member" on public.campaign_messages for insert
	to authenticated with check (
		sender = (select auth.uid()) and (select public.is_campaign_gm(campaign_id))
		and exists (select 1 from public.campaign_members m
			where m.campaign_id = campaign_messages.campaign_id and m.user_id = campaign_messages.recipient)
	);
create policy "Recipient marks message read" on public.campaign_messages for update
	to authenticated using (recipient = (select auth.uid()))
	with check (recipient = (select auth.uid()));
create policy "Campaign GM removes messages" on public.campaign_messages for delete
	to authenticated using ((select public.is_campaign_gm(campaign_id)));

revoke all on public.campaign_messages from public, anon, authenticated;
grant select, delete on public.campaign_messages to authenticated;
grant insert (id, campaign_id, recipient, from_label, body, image_path) on public.campaign_messages to authenticated;
grant update (read_at) on public.campaign_messages to authenticated;

create function public.can_read_message_image(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
	select case when object_name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
		then public.is_campaign_gm(pg_catalog.split_part(object_name, '/', 1)::uuid)
			or exists (select 1 from public.campaign_messages m where m.image_path = object_name and m.recipient = auth.uid())
		else false end;
$$;
create function public.can_write_message_image(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
	select case when object_name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
		then public.is_campaign_gm(pg_catalog.split_part(object_name, '/', 1)::uuid)
		else false end;
$$;
revoke all on function public.can_read_message_image(text), public.can_write_message_image(text) from public;
grant execute on function public.can_read_message_image(text), public.can_write_message_image(text) to authenticated;

do $$ begin
	if exists (select 1 from pg_catalog.pg_namespace where nspname = 'storage') then
		insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
		values ('campaign-message-images', 'campaign-message-images', false, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
		on conflict (id) do nothing;
		create policy "Message image readers" on storage.objects for select to authenticated
			using (bucket_id = 'campaign-message-images' and public.can_read_message_image(name));
		create policy "Message image GM adds" on storage.objects for insert to authenticated
			with check (bucket_id = 'campaign-message-images' and public.can_write_message_image(name));
		create policy "Message image GM removes" on storage.objects for delete to authenticated
			using (bucket_id = 'campaign-message-images' and public.can_write_message_image(name));
	end if;
end $$;

-- Realtime checks the same SELECT policy. Refetch the row through RLS on notice.
do $$ begin
	if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
		and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
			and schemaname = 'public' and tablename = 'campaign_messages') then
		alter publication supabase_realtime add table public.campaign_messages;
	end if;
end $$;
