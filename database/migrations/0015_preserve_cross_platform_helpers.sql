create or replace function claim_pairing_code(
  p_code_hash text,
  p_device_name text,
  p_platform text,
  p_architecture text,
  p_version text
)
returns helpers
language plpgsql
security invoker
set search_path = public
as $$
declare
  pairing pairing_codes;
  claimed_helper helpers;
begin
  select * into pairing
  from pairing_codes
  where code_hash = p_code_hash
    and claimed_at is null
    and expires_at > now()
  for update;

  if pairing.id is null then
    raise exception 'Pairing code is invalid or expired';
  end if;

  update helpers
  set status = 'revoked', revoked_at = now()
  where user_id = pairing.user_id
    and platform = p_platform
    and device_name <> p_device_name
    and revoked_at is null;

  insert into helpers (
    user_id, device_name, platform, architecture, version,
    status, last_seen_at, revoked_at
  ) values (
    pairing.user_id, p_device_name, p_platform, p_architecture, p_version,
    'online', now(), null
  )
  on conflict (user_id, device_name) do update set
    platform = excluded.platform,
    architecture = excluded.architecture,
    version = excluded.version,
    status = 'online',
    last_seen_at = now(),
    revoked_at = null
  where helpers.platform = excluded.platform
  returning * into claimed_helper;

  if claimed_helper.id is null then
    raise exception 'A device on another platform already uses this name';
  end if;

  update pairing_codes
  set claimed_at = now(), helper_id = claimed_helper.id
  where id = pairing.id;

  return claimed_helper;
end;
$$;
