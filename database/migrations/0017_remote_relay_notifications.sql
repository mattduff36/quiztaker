-- Wake the two private relay streams after a transaction commits. Frames
-- and commands stay in the existing lease-checked, encrypted transport.
create function notify_vitriol_remote_session() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_op = 'INSERT' then
    perform pg_notify('vt_h_' || replace(new.helper_id::text, '-', ''), '');
  elsif tg_op = 'DELETE' then
    perform pg_notify('vt_h_' || replace(old.helper_id::text, '-', ''), '');
    perform pg_notify('vt_v_' || replace(old.id::text, '-', ''), '');
  else
    if new.command_seq <> old.command_seq then
      perform pg_notify('vt_h_' || replace(new.helper_id::text, '-', ''), '');
    end if;
    if (new.frame_seq, new.acknowledged_seq, new.ready, new.status, new.helper_key)
       is distinct from
       (old.frame_seq, old.acknowledged_seq, old.ready, old.status, old.helper_key) then
      perform pg_notify('vt_v_' || replace(new.id::text, '-', ''), '');
    end if;
  end if;
  return null;
end;
$$;

create trigger vitriol_remote_session_changed
after insert or delete or update of command_seq, frame_seq, acknowledged_seq, ready, status, helper_key
on remote_sessions for each row execute function notify_vitriol_remote_session();

create function notify_vitriol_remote_reservation() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  perform pg_notify('vt_h_' || replace(new.id::text, '-', ''), '');
  return null;
end;
$$;

create trigger vitriol_remote_reservation_changed
after update of remote_session_id on helpers for each row
when (old.remote_session_id is distinct from new.remote_session_id)
execute function notify_vitriol_remote_reservation();
