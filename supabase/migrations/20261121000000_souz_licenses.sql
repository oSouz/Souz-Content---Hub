-- Licenças são concedidas pela operação administrativa, fora do Hub.
create table public.souz_licenses (
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id text not null check (product_id in ('bg-studio', 'screen-capture', 'grid-roll', 'hunter', 'lyra', 'lyricx')),
  max_devices smallint not null default 2 check (max_devices between 1 and 2),
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  primary key (user_id, product_id)
);

create table public.souz_license_activations (
  user_id uuid not null,
  product_id text not null,
  device_id uuid not null,
  activated_at timestamptz not null default now(),
  primary key (user_id, product_id, device_id),
  foreign key (user_id, product_id) references public.souz_licenses (user_id, product_id) on delete cascade,
  foreign key (user_id, device_id) references public.souz_devices (user_id, device_id) on delete cascade
);

create index on public.souz_license_activations (user_id, device_id);

alter table public.souz_licenses enable row level security;
alter table public.souz_license_activations enable row level security;
revoke all on public.souz_licenses, public.souz_license_activations from public, anon, authenticated;
grant select on public.souz_licenses, public.souz_license_activations to authenticated;

create policy "Conta consulta suas licenças" on public.souz_licenses
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Conta consulta suas ativações" on public.souz_license_activations
  for select to authenticated using (user_id = (select auth.uid()));

create function public.souz_list_licenses()
returns table (
  product_id text, max_devices smallint, expires_at timestamptz,
  status text, device_ids uuid[]
)
language sql
stable
set search_path = ''
as $$
  select l.product_id, l.max_devices, l.expires_at,
    case
      when l.revoked_at is not null then 'revoked'
      when l.expires_at <= now() then 'expired'
      else 'valid'
    end,
    array(
      select a.device_id from public.souz_license_activations a
      where a.user_id = l.user_id and a.product_id = l.product_id
      order by a.activated_at, a.device_id
    )
  from public.souz_licenses l
  where l.user_id = (select auth.uid())
  order by l.product_id;
$$;

create function public.souz_activate_license(p_product_id text, p_device_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  license public.souz_licenses%rowtype;
begin
  if account_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into license from public.souz_licenses
    where user_id = account_id and product_id = p_product_id for update;
  if not found or license.revoked_at is not null or license.expires_at <= now() then
    return 'unavailable';
  end if;

  perform 1 from public.souz_devices
    where user_id = account_id and device_id = p_device_id for key share;
  if not found then return 'unlinked'; end if;

  if exists (select 1 from public.souz_license_activations
    where user_id = account_id and product_id = p_product_id and device_id = p_device_id) then
    return 'active';
  end if;

  if (select count(*) from public.souz_license_activations
    where user_id = account_id and product_id = p_product_id) >= license.max_devices then
    return 'limit';
  end if;

  insert into public.souz_license_activations (user_id, product_id, device_id)
    values (account_id, p_product_id, p_device_id);
  return 'active';
end;
$$;

create function public.souz_deactivate_license(p_product_id text, p_device_id uuid)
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

  perform 1 from public.souz_licenses where user_id = account_id and product_id = p_product_id for update;
  delete from public.souz_license_activations
    where user_id = account_id and product_id = p_product_id and device_id = p_device_id;
end;
$$;

revoke execute on function public.souz_list_licenses() from public, anon;
revoke execute on function public.souz_activate_license(text, uuid) from public, anon;
revoke execute on function public.souz_deactivate_license(text, uuid) from public, anon;
grant execute on function public.souz_list_licenses() to authenticated;
grant execute on function public.souz_activate_license(text, uuid) to authenticated;
grant execute on function public.souz_deactivate_license(text, uuid) to authenticated;
