-- #83: one recap per #85 campaign session. Drafts are invisible to players.
create table public.session_recaps (
  session_id uuid primary key references public.campaign_sessions(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 5000),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function public.can_read_session_recap(p_session uuid, p_published timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.campaign_sessions s where s.id = p_session
      and (public.is_campaign_gm(s.campaign_id)
        or (p_published is not null and public.is_campaign_member(s.campaign_id)))
  );
$$;
create function public.can_edit_session_recap(p_session uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.campaign_sessions s where s.id = p_session
      and public.is_campaign_gm(s.campaign_id)
  );
$$;

-- Publishing a blank recap or publishing before a session begins is rejected.
create function public.check_session_recap() returns trigger
language plpgsql set search_path = '' as $$
declare session_start timestamptz;
begin
  if new.published_at is not null then
    select starts_at into session_start from public.campaign_sessions where id = new.session_id;
    if session_start > now() or char_length(btrim(new.body)) = 0 then
      raise exception 'Publish a non-empty recap after the session starts' using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger session_recap_check before insert or update on public.session_recaps
for each row execute function public.check_session_recap();
revoke all on function public.check_session_recap() from public, anon, authenticated;

alter table public.session_recaps enable row level security;
create policy "GM reads drafts and members read published recaps" on public.session_recaps
  for select to authenticated using (public.can_read_session_recap(session_id, published_at));
create policy "GM writes session recaps" on public.session_recaps
  for insert to authenticated with check (public.can_edit_session_recap(session_id));
create policy "GM edits session recaps" on public.session_recaps
  for update to authenticated using (public.can_edit_session_recap(session_id))
  with check (public.can_edit_session_recap(session_id));
create policy "GM removes session recaps" on public.session_recaps
  for delete to authenticated using (public.can_edit_session_recap(session_id));

revoke all on public.session_recaps from public, anon, authenticated;
grant select, delete on public.session_recaps to authenticated;
grant insert (session_id, body, published_at) on public.session_recaps to authenticated;
grant update (body, published_at) on public.session_recaps to authenticated;
revoke all on function public.can_read_session_recap(uuid, timestamptz), public.can_edit_session_recap(uuid) from public, anon, authenticated;
grant execute on function public.can_read_session_recap(uuid, timestamptz), public.can_edit_session_recap(uuid) to authenticated;

-- #85's scheduler only shows upcoming sessions, but its original DELETE policy
-- also allowed removing a past one. Keep past timeline rows and their recaps.
drop policy "Campaign GM cancels sessions" on public.campaign_sessions;
create policy "Campaign GM cancels future sessions without published recaps" on public.campaign_sessions
  for delete to authenticated using (
    (select public.is_campaign_gm(campaign_id)) and starts_at > now()
    and not exists (
      select 1 from public.session_recaps r
      where r.session_id = campaign_sessions.id and r.published_at is not null
    )
  );
