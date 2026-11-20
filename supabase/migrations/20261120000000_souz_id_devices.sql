create table public.souz_devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  label text not null check (char_length(label) between 1 and 80),
  linked_at timestamptz not null default now(),
  primary key (user_id, device_id)
);

alter table public.souz_devices enable row level security;
revoke all on public.souz_devices from anon, authenticated;
grant select on public.souz_devices to authenticated;

create policy "Conta pode consultar seus computadores"
  on public.souz_devices for select to authenticated
  using (user_id = (select auth.uid()));

create function public.souz_link_device(p_device_id uuid, p_label text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
begin
  if account_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Serializa inclusões e remoções do mesmo usuário para aplicar o limite.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account_id::text, 724602));

  update public.souz_devices
    set label = p_label
    where user_id = account_id and device_id = p_device_id;
  if found then return true; end if;

  if (select count(*) from public.souz_devices where user_id = account_id) >= 2 then
    return false;
  end if;

  insert into public.souz_devices (user_id, device_id, label)
    values (account_id, p_device_id, p_label);
  return true;
end;
$$;

create function public.souz_unlink_device(p_device_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
begin
  if account_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account_id::text, 724602));
  delete from public.souz_devices
    where user_id = account_id and device_id = p_device_id;
end;
$$;

revoke execute on function public.souz_link_device(uuid, text) from public, anon;
revoke execute on function public.souz_unlink_device(uuid) from public, anon;
grant execute on function public.souz_link_device(uuid, text) to authenticated;
grant execute on function public.souz_unlink_device(uuid) to authenticated;
