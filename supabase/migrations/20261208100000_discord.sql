-- #86: post rolls (and later recaps) to the group's Discord through a webhook
-- the GM sets. The webhook URL is a secret: no browser role can read it, not
-- even the GM after saving it. Only the discord-post Edge Function (service
-- role) reads it, after the functions below have checked the caller.

create table public.campaign_discord (
	campaign_id uuid primary key references public.campaigns (id) on delete cascade,
	webhook_url text not null check (webhook_url ~ '^https://(ptb\.|canary\.)?discord(app)?\.com/api/webhooks/[0-9]{5,30}/[A-Za-z0-9_-]{20,200}$'),
	updated_by uuid references auth.users (id) on delete set null,
	updated_at timestamptz not null default now()
);
alter table public.campaign_discord enable row level security; -- no policies: nothing through the API
revoke all on public.campaign_discord from public, anon, authenticated;

-- One row per post. A roll can be posted once; a failed post can be retried.
create table public.discord_deliveries (
	id uuid primary key default gen_random_uuid(),
	campaign_id uuid not null references public.campaigns (id) on delete cascade,
	kind text not null check (kind in ('test', 'roll')),
	source_id text, -- the roll's id; null for a test
	requested_by uuid references auth.users (id) on delete set null,
	requested_at timestamptz not null default now(),
	status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
	http_status integer
);
create unique index discord_deliveries_once on public.discord_deliveries (campaign_id, kind, source_id) where source_id is not null;
create index discord_deliveries_recent on public.discord_deliveries (campaign_id, requested_at desc);

alter table public.discord_deliveries enable row level security;
create policy "The GM sees a campaign's posts; members see their own" on public.discord_deliveries for select
	to authenticated using ((select public.is_campaign_gm(campaign_id)) or requested_by = (select auth.uid()));
revoke all on public.discord_deliveries from public, anon, authenticated;
grant select on public.discord_deliveries to authenticated;

-- GM: connect (or replace) the webhook, or disconnect with null.
create function public.set_discord_webhook(campaign uuid, url text)
returns void language plpgsql security definer set search_path = '' as $$
begin
	if not public.is_campaign_gm(campaign) then
		raise exception 'Only the campaign GM can connect Discord' using errcode = '42501';
	end if;
	if url is null or btrim(url) = '' then
		delete from public.campaign_discord where campaign_id = campaign;
		return;
	end if;
	if btrim(url) !~ '^https://(ptb\.|canary\.)?discord(app)?\.com/api/webhooks/[0-9]{5,30}/[A-Za-z0-9_-]{20,200}$' then
		raise exception 'That is not a Discord webhook URL' using errcode = '22023';
	end if;
	insert into public.campaign_discord (campaign_id, webhook_url, updated_by)
	values (campaign, btrim(url), auth.uid())
	on conflict (campaign_id) do update set webhook_url = excluded.webhook_url, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

-- GM: is it connected, and which webhook (its last 4 characters only)?
create function public.discord_status(campaign uuid)
returns table (connected boolean, hint text, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
	if not public.is_campaign_gm(campaign) then
		raise exception 'Only the campaign GM can see the Discord settings' using errcode = '42501';
	end if;
	return query select true, '…' || right(d.webhook_url, 4), d.updated_at
		from public.campaign_discord d where d.campaign_id = campaign
	union all select false, null::text, null::timestamptz
		where not exists (select 1 from public.campaign_discord d where d.campaign_id = campaign);
end;
$$;

-- Members: may I offer "post to Discord"?
create function public.discord_enabled(campaign uuid) returns boolean
language sql stable security definer set search_path = '' as $$
	select public.is_campaign_member(campaign) and exists (select 1 from public.campaign_discord d where d.campaign_id = campaign);
$$;

-- Step 1, Edge Function only, for the user it verified from their JWT: check
-- they may post this, rate-limit, record the delivery and return what to say.
-- Never returns the URL. Browsers can't call it, so every delivery it records
-- is one the Edge Function is about to send and settle.
create function public.discord_prepare(caller uuid, campaign uuid, kind text, source text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
	roll public.campaign_rolls;
	made uuid;
	title text;
	member_role text;
begin
	select m.role into member_role from public.campaign_members m where m.campaign_id = campaign and m.user_id = caller;
	if caller is null or member_role is null then
		raise exception 'Join that campaign first' using errcode = '42501';
	end if;
	if not exists (select 1 from public.campaign_discord d where d.campaign_id = campaign) then
		raise exception 'Discord is not connected' using errcode = 'P0008';
	end if;
	-- Serialize per campaign so the rate limit can't be raced.
	perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(campaign::text, 86));
	if (select count(*) from public.discord_deliveries d
		where d.campaign_id = campaign and d.requested_at > now() - interval '10 minutes') >= 20 then
		raise exception 'Too many posts. Wait a few minutes' using errcode = 'P0006';
	end if;
	select c.name into title from public.campaigns c where c.id = campaign;

	if kind = 'test' then
		if member_role <> 'gm' then
			raise exception 'Only the GM can send a test' using errcode = '42501';
		end if;
		insert into public.discord_deliveries (campaign_id, kind, requested_by) values (campaign, 'test', caller)
		returning id into made;
		return jsonb_build_object('delivery', made, 'kind', 'test', 'campaign', title);
	end if;

	if kind = 'roll' then
		-- Only your own roll, only one everyone at the table can already see.
		select * into roll from public.campaign_rolls r
		where source ~ '^[0-9a-f-]{36}$' and r.id = source::uuid and r.campaign_id = campaign
			and r.user_id = caller and not r.hidden;
		if roll.id is null then
			raise exception 'You can only post your own shared rolls' using errcode = 'P0002';
		end if;
		-- Only dice numbers go to Discord: whole numbers in a short list.
		if jsonb_typeof(roll.result -> 'rolls') is distinct from 'array'
			or jsonb_array_length(roll.result -> 'rolls') not between 1 and 200
			or exists (select 1 from jsonb_array_elements(roll.result -> 'rolls') n
				where jsonb_typeof(n) <> 'number' or (n #>> '{}') !~ '^-?\d{1,4}$')
			or jsonb_typeof(roll.result -> 'total') is distinct from 'number' or (roll.result ->> 'total') !~ '^-?\d{1,6}$'
			or (roll.result ? 'modifier' and ((roll.result ->> 'modifier') !~ '^-?\d{1,6}$'
				or jsonb_typeof(roll.result -> 'modifier') <> 'number')) then
			raise exception 'That roll cannot be posted' using errcode = '22023';
		end if;
		-- A failed post can be tried again, and so can one stuck sending: the
		-- Edge Function settles every post within seconds, so after two
		-- minutes it crashed.
		delete from public.discord_deliveries d
		where d.campaign_id = campaign and d.kind = 'roll' and d.source_id = source
			and (d.status = 'failed' or (d.status = 'sending' and d.requested_at < now() - interval '2 minutes'));
		insert into public.discord_deliveries (campaign_id, kind, source_id, requested_by)
		values (campaign, 'roll', source, caller)
		on conflict do nothing returning id into made;
		if made is null then
			raise exception 'That roll is already on Discord' using errcode = 'P0007';
		end if;
		return jsonb_build_object('delivery', made, 'kind', 'roll', 'campaign', title,
			'roller', roll.roller_name, 'label', roll.label, 'rollKind', roll.kind,
			'result', jsonb_build_object('rolls', roll.result -> 'rolls', 'total', roll.result -> 'total',
				'modifier', coalesce(roll.result -> 'modifier', '0'::jsonb)));
	end if;

	raise exception 'Unknown post' using errcode = '22023';
end;
$$;

-- Step 2, Edge Function only (service role): where to send a delivery that is waiting.
create function public.discord_target(delivery uuid) returns text
language sql stable security definer set search_path = '' as $$
	select d.webhook_url from public.discord_deliveries x
	join public.campaign_discord d on d.campaign_id = x.campaign_id
	where x.id = delivery and x.status = 'sending';
$$;

-- Step 3, Edge Function only: record how it went.
create function public.discord_finish(delivery uuid, ok boolean, http integer)
returns void language sql security definer set search_path = '' as $$
	update public.discord_deliveries set status = case when ok then 'sent' else 'failed' end, http_status = http
	where id = delivery and status = 'sending';
$$;

revoke all on function public.set_discord_webhook(uuid, text), public.discord_status(uuid), public.discord_enabled(uuid),
	public.discord_prepare(uuid, uuid, text, text), public.discord_target(uuid), public.discord_finish(uuid, boolean, integer)
from public, anon, authenticated;
grant execute on function public.set_discord_webhook(uuid, text), public.discord_status(uuid), public.discord_enabled(uuid)
	to authenticated;
do $$ begin
	if exists (select 1 from pg_roles where rolname = 'service_role') then
		grant execute on function public.discord_prepare(uuid, uuid, text, text), public.discord_target(uuid),
			public.discord_finish(uuid, boolean, integer) to service_role;
	end if;
end $$;
