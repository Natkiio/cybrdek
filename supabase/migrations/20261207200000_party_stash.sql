-- #76: the party's shared stash (eb and items) and a ledger of who moved what.
-- Members read all three tables. Nobody writes them directly: every move goes
-- through one function below that changes the stash and writes its ledger line
-- in the same transaction, so the two can never drift apart.

create table public.party_stash (
	campaign_id uuid primary key references public.campaigns (id) on delete cascade,
	eb bigint not null default 0 check (eb between 0 and 1000000000),
	updated_at timestamptz not null default now()
);

-- An item keeps the whole sheet entry (a weapon's damage, ammo, notes...), so
-- it comes back out exactly as it went in.
create table public.party_stash_items (
	id uuid primary key default gen_random_uuid(),
	campaign_id uuid not null references public.campaigns (id) on delete cascade,
	name text not null check (char_length(btrim(name)) between 1 and 80),
	item jsonb not null check (jsonb_typeof(item) = 'object' and octet_length(item::text) <= 20000),
	added_by uuid references auth.users (id) on delete set null,
	added_at timestamptz not null default now()
);
create index party_stash_items_campaign on public.party_stash_items (campaign_id, added_at);

-- Append-only: no policy or grant lets anyone edit or delete a line.
create table public.party_ledger (
	id bigint generated always as identity primary key,
	campaign_id uuid not null references public.campaigns (id) on delete cascade,
	actor uuid references auth.users (id) on delete set null,
	actor_name text not null,
	character_name text check (character_name is null or char_length(character_name) <= 80),
	action text not null check (action in ('put_eb', 'take_eb', 'put_item', 'take_item', 'add_loot', 'remove_item', 'correct_eb')),
	amount bigint, -- eb change for eb moves: + into the stash, - out of it
	item_name text check (item_name is null or char_length(item_name) <= 80),
	note text not null default '' check (char_length(note) <= 120),
	created_at timestamptz not null default now()
);
create index party_ledger_campaign_newest on public.party_ledger (campaign_id, id desc);

alter table public.party_stash enable row level security;
alter table public.party_stash_items enable row level security;
alter table public.party_ledger enable row level security;
create policy "Members read the stash" on public.party_stash for select
	to authenticated using ((select public.is_campaign_member(campaign_id)));
create policy "Members read stash items" on public.party_stash_items for select
	to authenticated using ((select public.is_campaign_member(campaign_id)));
create policy "Members read the ledger" on public.party_ledger for select
	to authenticated using ((select public.is_campaign_member(campaign_id)));

revoke all on public.party_stash, public.party_stash_items, public.party_ledger from public, anon, authenticated;
grant select on public.party_stash, public.party_stash_items, public.party_ledger to authenticated;

-- Who is acting, as the table knows them. Raises unless they're a member.
create function public.stash_actor(campaign uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
	who text;
begin
	if auth.uid() is null then
		raise exception 'Sign in first' using errcode = '42501';
	end if;
	select m.display_name into who from public.campaign_members m
	where m.campaign_id = campaign and m.user_id = auth.uid();
	if who is null then
		raise exception 'Join that campaign first' using errcode = '42501';
	end if;
	return who;
end;
$$;

create function public.stash_clean(value text, max integer) returns text
language sql immutable set search_path = '' as $$
	select nullif(left(btrim(coalesce(value, '')), max), '');
$$;

-- Put eb in (amount > 0) or take it out (amount < 0). Returns the new total.
create function public.stash_move_eb(campaign uuid, amount bigint, character_name text, note text default '')
returns bigint language plpgsql security definer set search_path = '' as $$
declare
	who text := public.stash_actor(campaign);
	total bigint;
begin
	if amount is null or amount = 0 or abs(amount) > 1000000000 then
		raise exception 'Enter a whole amount of eb' using errcode = '22023';
	end if;
	insert into public.party_stash (campaign_id) values (campaign) on conflict do nothing;
	update public.party_stash set eb = eb + amount, updated_at = now()
	where campaign_id = campaign and eb + amount between 0 and 1000000000
	returning eb into total;
	if total is null then
		raise exception 'The stash does not have that much eb' using errcode = 'P0001';
	end if;
	insert into public.party_ledger (campaign_id, actor, actor_name, character_name, action, amount, note)
	values (campaign, auth.uid(), who, public.stash_clean(character_name, 80),
		case when amount > 0 then 'put_eb' else 'take_eb' end, amount, coalesce(public.stash_clean(note, 120), ''));
	return total;
end;
$$;

-- Put a sheet item in, or (no character) add loot. Returns the new item's id.
create function public.stash_put_item(campaign uuid, item jsonb, character_name text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
	who text := public.stash_actor(campaign);
	label text;
	made uuid;
begin
	if item is null or jsonb_typeof(item) <> 'object' or jsonb_typeof(item -> 'name') is distinct from 'string' then
		raise exception 'That is not an item' using errcode = '22023';
	end if;
	label := public.stash_clean(item ->> 'name', 80);
	if label is null then
		raise exception 'Give the item a name' using errcode = '22023';
	end if;
	insert into public.party_stash_items (campaign_id, name, item, added_by)
	values (campaign, label, item, auth.uid()) returning id into made;
	insert into public.party_ledger (campaign_id, actor, actor_name, character_name, action, item_name)
	values (campaign, auth.uid(), who, public.stash_clean(character_name, 80),
		case when public.stash_clean(character_name, 80) is null then 'add_loot' else 'put_item' end, label);
	return made;
end;
$$;

-- Take an item out. Only one person can take it: the second gets P0002.
create function public.stash_take_item(campaign uuid, stash_item uuid, character_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
	who text := public.stash_actor(campaign);
	taken public.party_stash_items;
begin
	delete from public.party_stash_items where id = stash_item and campaign_id = campaign returning * into taken;
	if taken.id is null then
		raise exception 'Someone already took that item' using errcode = 'P0002';
	end if;
	insert into public.party_ledger (campaign_id, actor, actor_name, character_name, action, item_name)
	values (campaign, auth.uid(), who, public.stash_clean(character_name, 80), 'take_item', taken.name);
	return taken.item;
end;
$$;

-- GM only: throw an item away (sold, destroyed, a mistake).
create function public.stash_remove_item(campaign uuid, stash_item uuid, note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare
	who text := public.stash_actor(campaign);
	label text;
begin
	if not public.is_campaign_gm(campaign) then
		raise exception 'Only the GM can remove stash items' using errcode = '42501';
	end if;
	delete from public.party_stash_items where id = stash_item and campaign_id = campaign returning name into label;
	if label is null then
		raise exception 'Someone already took that item' using errcode = 'P0002';
	end if;
	insert into public.party_ledger (campaign_id, actor, actor_name, action, item_name, note)
	values (campaign, auth.uid(), who, 'remove_item', label, coalesce(public.stash_clean(note, 120), ''));
end;
$$;

-- GM only: set the pot to a number. The reason is required and logged.
create function public.stash_correct_eb(campaign uuid, total bigint, note text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
	who text := public.stash_actor(campaign);
	before bigint;
begin
	if not public.is_campaign_gm(campaign) then
		raise exception 'Only the GM can correct the stash' using errcode = '42501';
	end if;
	if total is null or total < 0 or total > 1000000000 then
		raise exception 'Enter a whole amount of eb' using errcode = '22023';
	end if;
	if public.stash_clean(note, 120) is null then
		raise exception 'Say why you are correcting it' using errcode = '22023';
	end if;
	insert into public.party_stash (campaign_id) values (campaign) on conflict do nothing;
	select eb into before from public.party_stash where campaign_id = campaign for update;
	update public.party_stash set eb = total, updated_at = now() where campaign_id = campaign;
	insert into public.party_ledger (campaign_id, actor, actor_name, action, amount, note)
	values (campaign, auth.uid(), who, 'correct_eb', total - before, public.stash_clean(note, 120));
	return total;
end;
$$;

revoke all on function public.stash_actor(uuid), public.stash_clean(text, integer),
	public.stash_move_eb(uuid, bigint, text, text), public.stash_put_item(uuid, jsonb, text),
	public.stash_take_item(uuid, uuid, text), public.stash_remove_item(uuid, uuid, text),
	public.stash_correct_eb(uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.stash_move_eb(uuid, bigint, text, text), public.stash_put_item(uuid, jsonb, text),
	public.stash_take_item(uuid, uuid, text), public.stash_remove_item(uuid, uuid, text),
	public.stash_correct_eb(uuid, bigint, text) to authenticated;

-- Every move writes a ledger line, so one Realtime table is enough to tell the
-- page to refetch (through RLS, like every other live table).
do $$ begin
	if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
		and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
			and schemaname = 'public' and tablename = 'party_ledger') then
		alter publication supabase_realtime add table public.party_ledger;
	end if;
end $$;
