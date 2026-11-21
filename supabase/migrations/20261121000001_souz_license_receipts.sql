alter table public.souz_devices add column machine_binding text
  check (machine_binding ~ '^[0-9a-f]{64}$');

create function public.souz_prepare_receipt(p_product_id text, p_device_id uuid, p_machine_binding text)
returns table (account_id uuid, license_expiration timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid := auth.uid();
  entitlement public.souz_licenses%rowtype;
  binding text;
begin
  if account is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_machine_binding is null or p_machine_binding !~ '^[0-9a-f]{64}$' then return; end if;

  select * into entitlement from public.souz_licenses
    where user_id = account and product_id = p_product_id for share;
  if not found or entitlement.revoked_at is not null or entitlement.expires_at <= now() then return; end if;

  select d.machine_binding into binding from public.souz_devices d
    where d.user_id = account and d.device_id = p_device_id for update;
  if not found or (binding is not null and binding <> p_machine_binding) then return; end if;

  perform 1 from public.souz_license_activations
    where user_id = account and product_id = p_product_id and device_id = p_device_id;
  if not found then return; end if;

  if binding is null then
    update public.souz_devices set machine_binding = p_machine_binding
      where user_id = account and device_id = p_device_id;
  end if;
  return query select account, entitlement.expires_at;
end;
$$;

revoke execute on function public.souz_prepare_receipt(text, uuid, text) from public, anon;
grant execute on function public.souz_prepare_receipt(text, uuid, text) to authenticated;
