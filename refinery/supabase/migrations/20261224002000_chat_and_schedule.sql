-- Chat turns, scheduled runs, and changes that were waiting for writes to be turned on.

-- A person writes messages as themselves. Only the backend writes Refinery's.
grant insert (org_id, conversation_id, role, blocks) on app.messages to authenticated;
create policy own_message on app.messages for insert to authenticated
  with check (role = 'user' and exists (select 1 from app.conversations c
    where c.id = conversation_id and c.org_id = messages.org_id and c.user_id = (select auth.uid())));

create function private.on_user_message() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into app.jobs (org_id, kind, payload, dedupe_key, priority, max_attempts)
    values (new.org_id, 'chat.turn', jsonb_build_object('conversation_id', new.conversation_id, 'message_id', new.id), new.id::text, 1, 2);
  return null;
end $$;
create trigger user_message after insert on app.messages for each row when (new.role = 'user')
  execute function private.on_user_message();

-- Chat has no run, so it reserves against the month only.
create function private.reserve_chat(amount numeric) returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
declare s app.org_settings; m date := date_trunc('month', now() at time zone 'UTC')::date;
begin
  if amount < 0 then raise exception 'amount must not be negative'; end if;
  select * into strict s from app.org_settings where org_id = private.current_org();
  if s.kill_switch then return false; end if;
  insert into app.monthly_spend (org_id, month) values (s.org_id, m) on conflict do nothing;
  update app.monthly_spend set spent_usd = spent_usd + amount
    where org_id = s.org_id and month = m and spent_usd + amount <= s.monthly_budget_usd;
  return found;
end $$;
create function private.settle_chat(reserved numeric, actual numeric) returns void
language sql volatile security definer set search_path = ''
as $$
  insert into app.monthly_spend (org_id, month, spent_usd)
    values (private.current_org(), date_trunc('month', now() at time zone 'UTC')::date, greatest(0, actual - reserved))
    on conflict (org_id, month) do update set spent_usd = greatest(0, app.monthly_spend.spent_usd - reserved + actual)
$$;

create function private.on_writes_enabled() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into app.jobs (org_id, kind, payload, dedupe_key, priority)
    select p.org_id, 'change.apply', jsonb_build_object('proposal_id', p.id), 'writes:' || p.id, 10
    from app.proposals p where p.org_id = new.org_id and p.connection_id = new.id and p.status = 'approved'
    on conflict do nothing;
  return null;
end $$;
create trigger writes_enabled after update of write_enabled on app.connections for each row
  when (new.write_enabled and not old.write_enabled) execute function private.on_writes_enabled();

-- The worker calls this every minute. It works across orgs, so it is a definer
-- function that does two fixed things and takes no arguments.
create function private.tick() returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare started integer;
begin
  update app.proposals set status = 'expired', status_reason = 'nobody decided in time'
    where status = 'pending' and expires_at <= now();
  insert into app.swarm_runs (org_id, goal_id, trigger, budget_usd)
    select g.org_id, g.id, 'schedule', least(g.run_budget_usd, s.max_run_budget_usd)
    from app.goals g join app.org_settings s on s.org_id = g.org_id
    where g.status in ('active', 'met') and g.cadence <> 'manual' and not s.kill_switch
      -- The first run is a person's decision.
      and exists (select 1 from app.swarm_runs r where r.goal_id = g.id)
      and not exists (select 1 from app.swarm_runs r where r.goal_id = g.id
        and (r.finished_at is null or r.created_at > now() - case g.cadence
          when 'hourly' then interval '1 hour' when 'daily' then interval '1 day' else interval '7 days' end));
  get diagnostics started = row_count;
  return started;
end $$;

-- Names for the people you share a workspace with. auth.users itself stays closed.
create function private.directory() returns table (org_id uuid, user_id uuid, email text)
language sql stable security definer set search_path = ''
as $$ select m.org_id, m.user_id, u.email::text from app.org_members m join auth.users u on u.id = m.user_id
      where m.org_id in (select private.my_orgs()) $$;

revoke execute on all functions in schema private from public;
grant execute on function private.directory() to authenticated;
grant execute on function private.reserve_chat(numeric), private.settle_chat(numeric, numeric), private.tick() to refinery_backend;
