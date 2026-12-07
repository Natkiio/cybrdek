-- #77 Night Market: a GM shop pin can hold stock, and players buy from it.
-- Owner's rules: no general store, only shop pins; hidden pins stay hidden; a
-- shop is CLOSED until the GM opens it; the price comes from the shop's stock,
-- never from the device. A purchase changes the character in the cloud (cash,
-- gear, money log) in the same transaction as the stock and the party ledger.

alter table public.map_pins add column shop_open boolean not null default false;

-- A stock item must survive the sheet's import checks once it's bought, or the
-- buyer's whole character would stop syncing. Mirrors validArmorState and the
-- cyberdeck rule in src/lib/storage/backup.ts.
create function public.valid_shop_item(item jsonb) returns boolean
language sql immutable set search_path = '' as $$
	select jsonb_typeof(item) = 'object'
		and octet_length(item::text) <= 20000
		and not (item ? 'cyberdeck') and not (item ? 'id') and not (item ? 'currentSp')
		and jsonb_typeof(item -> 'name') = 'string'
		and char_length(btrim(item ->> 'name')) between 1 and 80
		and item ->> 'kind' in ('weapon', 'armor', 'item')
		and (item ->> 'kind' <> 'armor' or (
			jsonb_typeof(item -> 'sp') = 'number' and (item ->> 'sp') ~ '^\d+$' and (item ->> 'sp')::int between 0 and 30
			and item ->> 'location' in ('head', 'body', 'both')
			and (not (item ? 'penalty') or ((item ->> 'penalty') ~ '^-?\d+$' and (item ->> 'penalty')::int between -10 and 0))
			and (not (item ? 'equipped') or jsonb_typeof(item -> 'equipped') = 'boolean')
			and (not (item ? 'armorType') or jsonb_typeof(item -> 'armorType') = 'string')))
		and (item ->> 'kind' <> 'item' or not (item ? 'quantity')
			or ((item ->> 'quantity') ~ '^\d+$' and (item ->> 'quantity')::int between 0 and 9999));
$$;

create table public.shop_stock (
	id uuid primary key default gen_random_uuid(),
	campaign_id uuid not null references public.campaigns (id) on delete cascade,
	pin_id uuid not null references public.map_pins (id) on delete cascade,
	name text not null check (char_length(btrim(name)) between 1 and 80),
	price bigint not null check (price between 0 and 1000000000),
	quantity integer check (quantity is null or quantity between 0 and 9999), -- null: unlimited
	item jsonb not null check (public.valid_shop_item(item)),
	created_at timestamptz not null default now()
);
create index shop_stock_pin on public.shop_stock (pin_id, created_at);

-- The stock belongs to a shop pin in the same campaign.
create function public.is_shop_pin(pin uuid, campaign uuid) returns boolean
language sql stable security definer set search_path = '' as $$
	select exists (select 1 from public.map_pins p where p.id = pin and p.campaign_id = campaign and p.category = 'shop');
$$;

alter table public.shop_stock enable row level security;
-- The map_pins subquery runs under the reader's own pin policy, so stock of a
-- hidden pin (or one with hidden lore) is invisible to players.
create policy "Readers of a shop pin see its stock" on public.shop_stock for select to authenticated
	using ((select public.is_campaign_gm(campaign_id)) or exists (select 1 from public.map_pins p where p.id = pin_id));
create policy "The campaign's GM stocks shops" on public.shop_stock for insert to authenticated
	with check ((select public.is_campaign_gm(campaign_id)) and public.is_shop_pin(pin_id, campaign_id));
create policy "The campaign's GM changes stock" on public.shop_stock for update to authenticated
	using ((select public.is_campaign_gm(campaign_id)))
	with check ((select public.is_campaign_gm(campaign_id)) and public.is_shop_pin(pin_id, campaign_id));
create policy "The campaign's GM removes stock" on public.shop_stock for delete to authenticated
	using ((select public.is_campaign_gm(campaign_id)));

revoke all on public.shop_stock from public, anon, authenticated;
grant select, delete on public.shop_stock to authenticated;
grant insert (campaign_id, pin_id, name, price, quantity, item) on public.shop_stock to authenticated;
grant update (name, price, quantity) on public.shop_stock to authenticated;

-- Purchases join the party's eurobucks ledger (#76).
alter table public.party_ledger drop constraint party_ledger_action_check;
alter table public.party_ledger add constraint party_ledger_action_check
	check (action in ('put_eb', 'take_eb', 'put_item', 'take_item', 'add_loot', 'remove_item', 'correct_eb', 'buy'));

-- Buy one of a stock line for one of your characters. Returns the character's
-- new cloud timestamp; the device then syncs to bring the sheet down.
create function public.buy_from_shop(stock uuid, character_id text, today text default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
	line public.shop_stock;
	pin public.map_pins;
	sheet public.characters;
	who text;
	cash bigint;
	gear jsonb;
	upkeep jsonb;
	money_log jsonb;
	bought jsonb;
	stamp bigint;
begin
	if auth.uid() is null then
		raise exception 'Sign in first' using errcode = '42501';
	end if;
	select * into line from public.shop_stock where id = stock for update;
	if line.id is not null then
		select * into pin from public.map_pins where id = line.pin_id;
	end if;
	-- Not found and not visible look the same, so a hidden shop gives nothing away.
	if line.id is null or pin.category <> 'shop' or not (
		public.is_campaign_gm(pin.campaign_id) or (pin.visible and (pin.lore_entry_id is null
			or exists (select 1 from public.lore_entries e where e.id = pin.lore_entry_id and e.visible)))
	) then
		raise exception 'That is no longer for sale' using errcode = 'P0002';
	end if;
	who := public.stash_actor(pin.campaign_id);
	if not pin.shop_open then
		raise exception 'The shop is closed' using errcode = 'P0003';
	end if;
	if line.quantity is not null and line.quantity < 1 then
		raise exception 'Sold out' using errcode = 'P0004';
	end if;

	select * into sheet from public.characters c
	where c.user_id = auth.uid() and c.id = character_id and c.deleted_at is null for update;
	if sheet.id is null then
		raise exception 'That character is not in your account' using errcode = '42501';
	end if;
	if sheet.campaign_id is distinct from pin.campaign_id then
		raise exception 'Put that character in this campaign first' using errcode = '42501';
	end if;
	if jsonb_typeof(sheet.data -> 'extra') <> 'object' then
		raise exception 'That sheet cannot be read' using errcode = '22023';
	end if;

	cash := case when jsonb_typeof(sheet.data #> '{extra,eb}') = 'number' and (sheet.data #>> '{extra,eb}') ~ '^\d+$'
		then (sheet.data #>> '{extra,eb}')::bigint else 0 end;
	if cash < line.price then
		raise exception 'Not enough eb' using errcode = 'P0001';
	end if;

	bought := line.item || jsonb_build_object('id', gen_random_uuid()::text);
	if bought ->> 'kind' = 'armor' then
		bought := bought || '{"equipped": false}'::jsonb;
	end if;
	gear := case when jsonb_typeof(sheet.data #> '{extra,gear}') = 'array' then sheet.data #> '{extra,gear}' else '[]'::jsonb end
		|| jsonb_build_array(bought);
	upkeep := case when jsonb_typeof(sheet.data #> '{extra,upkeep}') = 'object' then sheet.data #> '{extra,upkeep}'
		else '{"costs": [], "paidUntil": null}'::jsonb end;
	money_log := (case when jsonb_typeof(upkeep -> 'log') = 'array' then upkeep -> 'log' else '[]'::jsonb end)
		|| jsonb_build_array(jsonb_build_object(
			'date', case when today ~ '^\d{4}-\d{2}-\d{2}$' then today else to_char(now(), 'YYYY-MM-DD') end,
			'amount', -line.price,
			'note', left('Bought ' || line.name, 40)));
	-- Keep the newest 20, like the sheet does (MAX_LOG).
	money_log := coalesce((select jsonb_agg(e.value order by e.ord) from jsonb_array_elements(money_log) with ordinality e(value, ord)
		where e.ord > jsonb_array_length(money_log) - 20), '[]'::jsonb);
	stamp := greatest(sheet.updated_at + 1, (extract(epoch from clock_timestamp()) * 1000)::bigint);

	update public.characters c set
		data = jsonb_set(jsonb_set(jsonb_set(sheet.data, '{extra,eb}', to_jsonb(cash - line.price)),
			'{extra,gear}', gear), '{extra,upkeep}', jsonb_set(upkeep, '{log}', money_log)),
		updated_at = stamp
	where c.user_id = sheet.user_id and c.id = sheet.id;
	update public.shop_stock set quantity = quantity - 1 where id = line.id and quantity is not null;
	insert into public.party_ledger (campaign_id, actor, actor_name, character_name, action, amount, item_name, note)
	values (pin.campaign_id, auth.uid(), who, left(sheet.data ->> 'name', 80), 'buy', -line.price, line.name,
		left('at ' || pin.label, 120));
	return stamp;
end;
$$;

revoke all on function public.valid_shop_item(jsonb), public.is_shop_pin(uuid, uuid),
	public.buy_from_shop(uuid, text, text) from public, anon, authenticated;
-- valid_shop_item runs inside the stock table's CHECK as the GM, so it needs a grant too.
grant execute on function public.valid_shop_item(jsonb), public.is_shop_pin(uuid, uuid),
	public.buy_from_shop(uuid, text, text) to authenticated;
