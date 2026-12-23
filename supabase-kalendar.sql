-- Soukromý odkaz na kalendář s úkoly (v databázi už je spuštěné).
create table public.calendar_feeds (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  token text not null unique default encode(extensions.gen_random_bytes(24), 'hex')
);
alter table public.calendar_feeds enable row level security;
create policy "muj kalendar cte" on public.calendar_feeds for select to authenticated using (user_id = auth.uid());
create policy "muj kalendar zaklada" on public.calendar_feeds for insert to authenticated with check (user_id = auth.uid());
create policy "muj kalendar rusi" on public.calendar_feeds for delete to authenticated using (user_id = auth.uid());
revoke all on public.calendar_feeds from anon, authenticated, service_role;
-- Token vždy vytvoří databáze, aplikace ho nemůže zvolit.
grant select, delete, insert (user_id) on public.calendar_feeds to authenticated;
grant select on public.calendar_feeds to service_role;
