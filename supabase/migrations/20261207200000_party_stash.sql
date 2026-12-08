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
	item jsonb not null,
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
	-- The device's id for the move. A move retried after a lost reply carries
	-- the same id, and the database does it at most once.
	op uuid unique,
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
grant select on public.party_stash, public.party_stash_items to authenticated;
-- Every column but op, which is only for spotting a retried move.
grant select (id, campaign_id, actor, actor_name, character_name, action, amount, item_name, note, created_at)
	on public.party_ledger to authenticated;

-- ---- sheet helpers, shared with the Night Market (#77) ----------------------
-- A move changes the character in the cloud in the same transaction as the
-- stash, so the two can never disagree. The device syncs before and after.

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

-- An item a sheet will accept, stored without its id (each sheet gives its own).
-- Mirrors validArmorState and the cyberdeck rule in src/lib/storage/backup.ts,
-- so a stored item can never stop a character from syncing.
create function public.valid_gear_item(item jsonb) returns boolean
language sql immutable set search_path = '' as $$
	select coalesce(jsonb_typeof(item) = 'object'
		and octet_length(item::text) <= 20000
		and not (item ? 'cyberdeck') and not (item ? 'id')
		and jsonb_typeof(item -> 'name') = 'string'
		and char_length(btrim(item ->> 'name')) between 1 and 80
		and item ->> 'kind' in ('weapon', 'armor', 'item')
		and (not (item ? 'notes') or jsonb_typeof(item -> 'notes') = 'string')
		and (item ->> 'kind' <> 'armor' or (
			jsonb_typeof(item -> 'sp') = 'number' and (item ->> 'sp') ~ '^\d+$' and (item ->> 'sp')::int between 0 and 30
			and item ->> 'location' in ('head', 'body', 'both')
			and (not (item ? 'penalty') or ((item ->> 'penalty') ~ '^-?\d+$' and (item ->> 'penalty')::int between -10 and 0))
			and (not (item ? 'equipped') or jsonb_typeof(item -> 'equipped') = 'boolean')
			and (not (item ? 'armorType') or jsonb_typeof(item -> 'armorType') = 'string')))
		-- Worn-down armor keeps its damage: SP left per location, 0 up to the armor's SP.
		and (not (item ? 'currentSp') or (item ->> 'kind' = 'armor' and jsonb_typeof(item -> 'currentSp') = 'object'
			and not exists (select 1 from jsonb_each(item -> 'currentSp') e
				where e.key not in ('head', 'body') or jsonb_typeof(e.value) <> 'number'
					or (case when (e.value #>> '{}') ~ '^\d+$' then (e.value #>> '{}')::numeric else -1 end)
						not between 0 and (case when (item ->> 'sp') ~ '^\d+$' then (item ->> 'sp')::numeric else -1 end))))
		and (item ->> 'kind' <> 'item' or not (item ? 'quantity')
			or ((item ->> 'quantity') ~ '^\d+$' and (item ->> 'quantity')::int between 0 and 9999)), false);
$$;

alter table public.party_stash_items add constraint party_stash_items_item_check check (public.valid_gear_item(item));

-- Has the caller already made this move? (See party_ledger.op.)
create function public.stash_replayed(move uuid) returns boolean
language sql stable security definer set search_path = '' as $$
	select move is not null and exists (select 1 from public.party_ledger l where l.op = move and l.actor = auth.uid());
$$;

-- The caller's own character in this campaign, locked for the move.
create function public.stash_sheet(campaign uuid, character_id text) returns public.characters
language plpgsql security definer set search_path = '' as $$
declare
	sheet public.characters;
begin
	select * into sheet from public.characters c
	where c.user_id = auth.uid() and c.id = character_id and c.deleted_at is null for update;
	if sheet.id is null then
		raise exception 'That character is not in your account' using errcode = '42501';
	end if;
	if sheet.campaign_id is distinct from campaign then
		raise exception 'Put that character in this campaign first' using errcode = '42501';
	end if;
	if jsonb_typeof(sheet.data -> 'extra') is distinct from 'object' then
		raise exception 'That sheet cannot be read' using errcode = '22023';
	end if;
	return sheet;
end;
$$;

create function public.sheet_eb(data jsonb) returns bigint
language sql immutable set search_path = '' as $$
	select case when jsonb_typeof(data #> '{extra,eb}') = 'number' and (data #>> '{extra,eb}') ~ '^\d+$'
		then (data #>> '{extra,eb}')::bigint else 0 end;
$$;

create function public.sheet_gear(data jsonb) returns jsonb
language sql immutable set search_path = '' as $$
	select case when jsonb_typeof(data #> '{extra,gear}') = 'array' then data #> '{extra,gear}' else '[]'::jsonb end;
$$;

-- Write a changed sheet: new cash and gear, plus a money-log line when cash
-- moved (newest 20 kept, like the sheet). Returns the new cloud timestamp,
-- always later than the last one so every device takes it.
create function public.save_sheet_change(sheet public.characters, eb bigint, gear jsonb, note text, today text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
	cash bigint := public.sheet_eb(sheet.data);
	upkeep jsonb;
	money_log jsonb;
	stamp bigint := greatest(sheet.updated_at + 1, (extract(epoch from clock_timestamp()) * 1000)::bigint);
	next_data jsonb := jsonb_set(jsonb_set(sheet.data, '{extra,eb}', to_jsonb(eb)), '{extra,gear}', gear);
begin
	if eb <> cash then
		upkeep := case when jsonb_typeof(sheet.data #> '{extra,upkeep}') = 'object' then sheet.data #> '{extra,upkeep}'
			else '{"costs": [], "paidUntil": null}'::jsonb end;
		money_log := (case when jsonb_typeof(upkeep -> 'log') = 'array' then upkeep -> 'log' else '[]'::jsonb end)
			|| jsonb_build_array(jsonb_build_object(
				'date', case when today ~ '^\d{4}-\d{2}-\d{2}$' then today else to_char(now(), 'YYYY-MM-DD') end,
				'amount', eb - cash,
				'note', left(note, 40)));
		money_log := coalesce((select jsonb_agg(e.value order by e.ord) from jsonb_array_elements(money_log) with ordinality e(value, ord)
			where e.ord > jsonb_array_length(money_log) - 20), '[]'::jsonb);
		next_data := jsonb_set(next_data, '{extra,upkeep}', jsonb_set(upkeep, '{log}', money_log));
	end if;
	update public.characters c set data = next_data, updated_at = stamp
	where c.user_id = sheet.user_id and c.id = sheet.id;
	return stamp;
end;
$$;

-- An item as it lands on a sheet: its own id, and armor unworn so SP doesn't change by itself.
create function public.gear_for_sheet(item jsonb) returns jsonb
language sql volatile set search_path = '' as $$
	select item || jsonb_build_object('id', gen_random_uuid()::text)
		|| case when item ->> 'kind' = 'armor' then '{"equipped": false}'::jsonb else '{}'::jsonb end;
$$;

-- ---- moves -------------------------------------------------------------------

-- Put eb in from a sheet (amount > 0) or take it onto a sheet (amount < 0).
-- Returns the stash's new total.
create function public.stash_move_eb(campaign uuid, character_id text, amount bigint, note text default '', today text default null, op uuid default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
	who text := public.stash_actor(campaign);
	sheet public.characters := public.stash_sheet(campaign, character_id);
	cash bigint := public.sheet_eb(sheet.data);
	total bigint;
begin
	if public.stash_replayed(op) then
		return (select s.eb from public.party_stash s where s.campaign_id = campaign);
	end if;
	if amount is null or amount = 0 or abs(amount) > 1000000000 then
		raise exception 'Enter a whole amount of eb' using errcode = '22023';
	end if;
	if cash - amount < 0 then
		raise exception 'Not enough eb on that sheet' using errcode = 'P0005';
	end if;
	if cash - amount > 1000000000 then
		raise exception 'That is more eb than a sheet can hold' using errcode = '22023';
	end if;
	insert into public.party_stash (campaign_id) values (campaign) on conflict do nothing;
	update public.party_stash set eb = eb + amount, updated_at = now()
	where campaign_id = campaign and eb + amount between 0 and 1000000000
	returning eb into total;
	if total is null then
		raise exception 'The stash does not have that much eb' using errcode = 'P0001';
	end if;
	perform public.save_sheet_change(sheet, cash - amount, public.sheet_gear(sheet.data),
		case when amount > 0 then 'To party stash' else 'From party stash' end, today);
	insert into public.party_ledger (campaign_id, actor, actor_name, character_name, action, amount, note, op)
	values (campaign, auth.uid(), who, left(sheet.data ->> 'name', 80),
		case when amount > 0 then 'put_eb' else 'take_eb' end, amount, coalesce(public.stash_clean(note, 120), ''), op);
	return total;
end;
$$;

-- Move one item from a sheet (by its gear id) into the stash.
create function public.stash_put_item(campaign uuid, character_id text, gear_id text, op uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
	who text := public.stash_actor(campaign);
	sheet public.characters := public.stash_sheet(campaign, character_id);
	gear jsonb := public.sheet_gear(sheet.data);
	item jsonb;
	made uuid;
begin
	if public.stash_replayed(op) then return null; end if;
	select g.value into item from jsonb_array_elements(gear) g where g.value ->> 'id' = gear_id limit 1;
	if item is null then
		raise exception 'That item is no longer on the sheet' using errcode = 'P0002';
	end if;
	item := item - 'id';
	if not public.valid_gear_item(item) then
		raise exception 'That item cannot go in the stash' using errcode = '22023';
	end if;
	insert into public.party_stash_items (campaign_id, name, item, added_by)
	values (campaign, btrim(item ->> 'name'), item, auth.uid()) returning id into made;
	perform public.save_sheet_change(sheet, public.sheet_eb(sheet.data),
		coalesce((select jsonb_agg(g.value order by g.ord) from jsonb_array_elements(gear) with ordinality g(value, ord)
			where g.value ->> 'id' is distinct from gear_id), '[]'::jsonb), '', null);
	insert into public.party_ledger (campaign_id, actor, actor_name, character_name, action, item_name, op)
	values (campaign, auth.uid(), who, left(sheet.data ->> 'name', 80), 'put_item', btrim(item ->> 'name'), op);
	return made;
end;
$$;

-- Loot found in play: a plain named item, built here, from no sheet.
create function public.stash_add_loot(campaign uuid, item_name text, quantity integer default 1, op uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
	who text := public.stash_actor(campaign);
	label text := public.stash_clean(item_name, 80);
	made uuid;
begin
	if public.stash_replayed(op) then return null; end if;
	if label is null then
		raise exception 'Give the item a name' using errcode = '22023';
	end if;
	if quantity is null or quantity < 1 or quantity > 9999 then
		raise exception 'Quantity is a whole number from 1 to 9999' using errcode = '22023';
	end if;
	insert into public.party_stash_items (campaign_id, name, item, added_by)
	values (campaign, label, jsonb_build_object('kind', 'item', 'name', label, 'quantity', quantity), auth.uid())
	returning id into made;
	insert into public.party_ledger (campaign_id, actor, actor_name, action, item_name, op)
	values (campaign, auth.uid(), who, 'add_loot', label, op);
	return made;
end;
$$;

-- Take an item onto a sheet. Only one person can take it: the second gets P0002.
create function public.stash_take_item(campaign uuid, character_id text, stash_item uuid, op uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
	who text := public.stash_actor(campaign);
	sheet public.characters := public.stash_sheet(campaign, character_id);
	taken public.party_stash_items;
begin
	if public.stash_replayed(op) then return; end if;
	delete from public.party_stash_items where id = stash_item and campaign_id = campaign returning * into taken;
	if taken.id is null then
		raise exception 'Someone already took that item' using errcode = 'P0002';
	end if;
	perform public.save_sheet_change(sheet, public.sheet_eb(sheet.data),
		public.sheet_gear(sheet.data) || jsonb_build_array(public.gear_for_sheet(taken.item)), '', null);
	insert into public.party_ledger (campaign_id, actor, actor_name, character_name, action, item_name, op)
	values (campaign, auth.uid(), who, left(sheet.data ->> 'name', 80), 'take_item', taken.name, op);
end;
$$;

-- GM only: throw an item away (sold, destroyed, a mistake).
create function public.stash_remove_item(campaign uuid, stash_item uuid, note text default '', op uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
	who text := public.stash_actor(campaign);
	label text;
begin
	if public.stash_replayed(op) then return; end if;
	if not public.is_campaign_gm(campaign) then
		raise exception 'Only the GM can remove stash items' using errcode = '42501';
	end if;
	delete from public.party_stash_items where id = stash_item and campaign_id = campaign returning name into label;
	if label is null then
		raise exception 'Someone already took that item' using errcode = 'P0002';
	end if;
	insert into public.party_ledger (campaign_id, actor, actor_name, action, item_name, note, op)
	values (campaign, auth.uid(), who, 'remove_item', label, coalesce(public.stash_clean(note, 120), ''), op);
end;
$$;

-- GM only: set the pot to a number. The reason is required and logged.
create function public.stash_correct_eb(campaign uuid, total bigint, note text, op uuid default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
	who text := public.stash_actor(campaign);
	before bigint;
begin
	if public.stash_replayed(op) then
		return (select s.eb from public.party_stash s where s.campaign_id = campaign);
	end if;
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
	insert into public.party_ledger (campaign_id, actor, actor_name, action, amount, note, op)
	values (campaign, auth.uid(), who, 'correct_eb', total - before, public.stash_clean(note, 120), op);
	return total;
end;
$$;

-- Helpers are for these functions only; nobody calls them through the API.
revoke all on function public.stash_actor(uuid), public.stash_replayed(uuid), public.stash_clean(text, integer), public.valid_gear_item(jsonb),
	public.stash_sheet(uuid, text), public.sheet_eb(jsonb), public.sheet_gear(jsonb),
	public.save_sheet_change(public.characters, bigint, jsonb, text, text), public.gear_for_sheet(jsonb),
	public.stash_move_eb(uuid, text, bigint, text, text, uuid), public.stash_put_item(uuid, text, text, uuid),
	public.stash_add_loot(uuid, text, integer, uuid), public.stash_take_item(uuid, text, uuid, uuid),
	public.stash_remove_item(uuid, uuid, text, uuid), public.stash_correct_eb(uuid, bigint, text, uuid)
from public, anon, authenticated;
grant execute on function public.stash_move_eb(uuid, text, bigint, text, text, uuid), public.stash_put_item(uuid, text, text, uuid),
	public.stash_add_loot(uuid, text, integer, uuid), public.stash_take_item(uuid, text, uuid, uuid),
	public.stash_remove_item(uuid, uuid, text, uuid), public.stash_correct_eb(uuid, bigint, text, uuid)
to authenticated;

-- Every move writes a ledger line, so one Realtime table is enough to tell the
-- page to refetch (through RLS, like every other live table).
do $$ begin
	if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
		and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
			and schemaname = 'public' and tablename = 'party_ledger') then
		alter publication supabase_realtime add table public.party_ledger;
	end if;
end $$;
