-- At autonomy level 1 an approved change waits for someone to press Apply.
-- At level 2 and above, or when a policy approved it, it may be applied at once.

create table app.releases (
  org_id uuid not null,
  proposal_id uuid not null,
  requested_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  primary key (org_id, proposal_id),
  foreign key (org_id, proposal_id) references app.proposals (org_id, id) on delete cascade
);
alter table app.releases enable row level security;
create policy backend_scope on app.releases to refinery_backend
  using (org_id = (select private.current_org())) with check (org_id = (select private.current_org()));
create policy member_read on app.releases for select to authenticated using (org_id in (select private.my_orgs()));
create policy approver_release on app.releases for insert to authenticated
  with check (requested_by = (select auth.uid()) and org_id in (select private.my_orgs_as(array['owner', 'admin', 'approver'])));
grant select, insert on app.releases to authenticated;
grant select on app.releases to refinery_backend;

-- The lower of the org's ceiling and the goal's own level decides.
create function private.releasable(proposal uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from app.releases r where r.proposal_id = p.id)
      or exists (select 1 from app.approvals a where a.proposal_id = p.id and a.kind = 'policy')
      or least(s.autonomy_ceiling, coalesce(g.autonomy, 3)) >= 2
  from app.proposals p
  join app.org_settings s on s.org_id = p.org_id
  left join app.swarm_runs r on r.id = p.run_id
  left join app.goals g on g.id = r.goal_id
  where p.id = proposal
$$;

create function private.on_release() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (select status from app.proposals where org_id = new.org_id and id = new.proposal_id) is distinct from 'approved' then
    raise exception 'only an approved change can be applied' using errcode = 'RF007';
  end if;
  -- Its own key: the job made at approval may be running, and may already have decided to wait.
  insert into app.jobs (org_id, kind, payload, dedupe_key, priority)
    values (new.org_id, 'change.apply', jsonb_build_object('proposal_id', new.proposal_id), 'release:' || new.proposal_id, 10);
  return null;
end $$;
create trigger on_release after insert on app.releases for each row execute function private.on_release();
create trigger audit after insert or update or delete on app.releases for each row execute function private.audit();

create function private.check_release() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.rollback_of is null and not private.releasable(new.proposal_id) then
    raise exception 'approved, but nobody has pressed Apply' using errcode = 'RF019';
  end if;
  return new;
end $$;
create trigger check_release before insert on app.changes for each row execute function private.check_release();

revoke execute on all functions in schema private from public;
grant execute on function private.releasable(uuid) to refinery_backend;
