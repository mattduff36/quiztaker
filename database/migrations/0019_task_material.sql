alter table operations_drafts add column material_task_started_at timestamptz;
create function mark_material_task_start() returns trigger language plpgsql as $$
begin
  if new.session_id is distinct from old.session_id or
     new.draft->>'taskResetId' is distinct from old.draft->>'taskResetId' then
    new.material_task_started_at := clock_timestamp();
  end if;
  return new;
end $$;
create trigger operations_material_task_reset before update on operations_drafts
for each row execute function mark_material_task_start();

create table task_documents (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  helper_id uuid not null references helpers(id) on delete cascade,
  session_id uuid not null references browser_sessions(id) on delete cascade,
  task_key text not null,
  title text not null,
  source text not null check (source in ('upload','course')),
  page_count integer not null check (page_count > 0),
  pages jsonb not null check (jsonb_typeof(pages) = 'array'),
  content_hash text not null,
  created_at timestamptz not null default now(),
  unique(user_id,helper_id,session_id,task_key,content_hash)
);
alter table task_documents enable row level security;
create policy task_documents_owner on task_documents using (user_id=current_app_user_id()) with check (user_id=current_app_user_id());
