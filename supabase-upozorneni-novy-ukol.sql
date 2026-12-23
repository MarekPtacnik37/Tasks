-- Upozornění na nový úkol od pomocníka (v databázi už je spuštěné).
alter table public.inbox add column notified boolean not null default false;
grant select, update (notified) on public.inbox to service_role;

create function public.inbox_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://ouezobfgpbcecgmzkovx.supabase.co/functions/v1/remind',
    body := jsonb_build_object('action', 'new', 'id', new.id),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 10000);
  return new;
exception when others then
  -- Ukol se musi ulozit, i kdyz se upozorneni nepodari odeslat.
  raise warning 'inbox_notify: %', sqlerrm;
  return new;
end $$;

revoke execute on function public.inbox_notify() from public, anon, authenticated;

create trigger inbox_notify after insert on public.inbox
for each row execute function public.inbox_notify();
