create table codex_coordination (
  helper_id uuid primary key references helpers(id) on delete cascade,
  user_id text not null references profiles(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  request_id uuid,
  job_id uuid references jobs(id) on delete cascade,
  request_expires_at timestamptz,
  observation jsonb,
  reply jsonb
);

alter table codex_coordination enable row level security;
create policy own_codex_coordination on codex_coordination for all
  using (user_id = current_app_user_id())
  with check (user_id = current_app_user_id());
