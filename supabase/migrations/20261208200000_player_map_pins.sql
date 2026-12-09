-- #69: party pins are shared by players, and never visible to the GM.
alter table public.campaigns add column player_pins_enabled boolean not null default true;
grant update (player_pins_enabled) on public.campaigns to authenticated;

create function public.can_use_player_pins(campaign uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.campaign_members m
    join public.campaigns c on c.id = m.campaign_id
    where m.campaign_id = campaign and m.user_id = auth.uid()
      and m.role = 'player' and c.player_pins_enabled
  );
$$;
revoke all on function public.can_use_player_pins(uuid) from public, anon, authenticated;
grant execute on function public.can_use_player_pins(uuid) to authenticated;

create table public.player_map_pins (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  map_id uuid references public.campaign_maps(id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  x real not null check (x >= 0 and x <= 8192),
  y real not null check (y >= 0 and y <= 8192),
  label text not null check (char_length(btrim(label)) between 1 and 80),
  note text not null default '' check (char_length(note) <= 500),
  category text not null default 'note' check (category in ('note', 'lead', 'danger', 'loot', 'other')),
  lore_entry_id uuid references public.lore_entries(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index player_map_pins_map on public.player_map_pins(campaign_id, map_id);
create trigger player_map_pins_touch before update on public.player_map_pins
  for each row execute function public.touch_updated_at();
create trigger check_player_pin_on_map before insert or update on public.player_map_pins
  for each row execute function public.check_pin_on_map();

create function public.check_player_pin_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.map_id is null and new.campaign_id <> '00000000-0000-4000-8000-000000000001'::uuid then
    raise exception 'That campaign needs an uploaded map.' using errcode = '23514';
  end if;
  if new.lore_entry_id is not null
    and (tg_op = 'INSERT' or new.lore_entry_id is distinct from old.lore_entry_id)
    and not exists (
    select 1 from public.lore_entries e where e.id = new.lore_entry_id
      and e.campaign_id = new.campaign_id and e.visible
  ) then
    raise exception 'Link only visible lore in this campaign.' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger check_player_pin_link before insert or update on public.player_map_pins
  for each row execute function public.check_player_pin_link();
revoke all on function public.check_player_pin_link() from public, anon, authenticated;

alter table public.player_map_pins enable row level security;
create policy "Players share party pins" on public.player_map_pins for select to authenticated
  using (public.can_use_player_pins(campaign_id) and (author_id = (select auth.uid())
    or lore_entry_id is null or exists (
    select 1 from public.lore_entries e where e.id = lore_entry_id
      and e.campaign_id = player_map_pins.campaign_id and e.visible
  )));
create policy "Players add their own party pins" on public.player_map_pins for insert to authenticated
  with check (public.can_use_player_pins(campaign_id) and author_id = (select auth.uid()));
create policy "Authors edit their party pins" on public.player_map_pins for update to authenticated
  using (public.can_use_player_pins(campaign_id) and author_id = (select auth.uid()))
  with check (public.can_use_player_pins(campaign_id) and author_id = (select auth.uid()));
create policy "Authors remove their party pins" on public.player_map_pins for delete to authenticated
  using (public.can_use_player_pins(campaign_id) and author_id = (select auth.uid()));

revoke all on public.player_map_pins from public, anon, authenticated;
grant select, delete on public.player_map_pins to authenticated;
grant insert (campaign_id, map_id, x, y, label, note, category, lore_entry_id) on public.player_map_pins to authenticated;
grant update (x, y, label, note, category, lore_entry_id) on public.player_map_pins to authenticated;
