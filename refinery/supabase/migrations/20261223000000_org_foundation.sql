-- Refinery org foundation: tenancy, connections, goals, swarm runs, and the
-- approval gate. The rules that keep a human in control live HERE, in the
-- database, so that no bug in an agent, a worker or the web app can skip them.
--
-- Schemas
--   app      tenant tables. Do NOT add it to Supabase's "Exposed schemas":
--            the web server reaches it over a Postgres connection (BUILD.md 6.3).
--   private  security definer helpers. Never exposed.
--
-- Roles
--   authenticated     a signed-in person; auth.uid() identifies them
--   refinery_backend  workers and server-only routes; NOT bypassrls, sees one
--                     org at a time through the app.org_id setting

create schema if not exists app;
create schema if not exists private;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'refinery_backend') then
    create role refinery_backend nologin noinherit;
  end if;
end $$;

revoke all on schema app, private from public;
grant usage on schema app, private to authenticated, refinery_backend;

------------------------------------------------------------------------------
-- 1. Tenancy
------------------------------------------------------------------------------

create table app.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  status text not null default 'active' check (status in ('active', 'suspended', 'closing')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

-- owner     everything, including other owners
-- admin     members, connections, policies, settings; can approve
-- approver  decides proposals and requests rollbacks
-- operator  goals, monitors, runs, chat; cannot approve
-- viewer    read only
create table app.org_members (
  org_id uuid not null references app.orgs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'approver', 'operator', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index on app.org_members (user_id);

create table app.org_settings (
  org_id uuid primary key references app.orgs (id) on delete cascade,
  timezone text not null default 'UTC',
  -- 0 observe, 1 propose, 2 act after approval, 3 act alone inside a policy
  autonomy_ceiling smallint not null default 1 check (autonomy_ceiling between 0 and 3),
  two_person_rule boolean not null default false,
  kill_switch boolean not null default false,
  max_run_budget_usd numeric(12, 4) not null default 5 check (max_run_budget_usd >= 0),
  monthly_budget_usd numeric(12, 4) not null default 100 check (monthly_budget_usd >= 0),
  max_concurrent_jobs smallint not null default 8 check (max_concurrent_jobs between 1 and 200),
  record_retention_days integer not null default 400 check (record_retention_days between 30 and 3650),
  updated_at timestamptz not null default now()
);

create table app.org_domains (
  org_id uuid not null references app.orgs (id) on delete cascade,
  domain text not null check (domain = lower(domain) and domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  verification_token text not null default replace(gen_random_uuid()::text, '-', ''),
  verified_at timestamptz,
  auto_join_role text not null default 'viewer' check (auto_join_role in ('viewer', 'operator')),
  created_at timestamptz not null default now(),
  primary key (org_id, domain)
);
-- Two orgs may both claim a domain; only one can prove it.
create unique index org_domains_one_verified on app.org_domains (domain) where verified_at is not null;

create table app.org_invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.orgs (id) on delete cascade,
  email text not null check (email = lower(email)),
  role text not null check (role in ('admin', 'approver', 'operator', 'viewer')),
  token_hash text not null unique,
  invited_by uuid not null references auth.users (id),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create index on app.org_invites (org_id);

------------------------------------------------------------------------------
-- 2. Connections and the mirrored records
------------------------------------------------------------------------------

create table app.connections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.orgs (id) on delete cascade,
  provider text not null check (provider in ('hubspot', 'salesforce', 'google_sheets', 'bigquery', 'csv', 'slack', 'fake')),
  environment text not null default 'production' check (environment in ('production', 'sandbox')),
  display_name text not null,
  external_account_id text not null,
  status text not null default 'active' check (status in ('active', 'needs_reauth', 'paused', 'disconnected')),
  -- Off until an admin turns it on. No agent can.
  write_enabled boolean not null default false,
  scopes text[] not null default '{}',
  secret_ref text,               -- a pointer into Vault or Secret Manager, never the secret
  sync_cursor jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, provider, external_account_id)
);

create table app.crm_records (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.orgs (id) on delete cascade,
  connection_id uuid not null,
  object_type text not null,
  external_id text not null,
  props jsonb not null default '{}',
  source_updated_at timestamptz,
  synced_at timestamptz not null default now(),
  deleted_at timestamptz,
  merged_into text,
  unique (org_id, id),
  unique (org_id, connection_id, object_type, external_id),
  foreign key (org_id, connection_id) references app.connections (org_id, id) on delete cascade
);
create index on app.crm_records (org_id, object_type, source_updated_at desc) where deleted_at is null;

create table app.crm_links (
  org_id uuid not null,
  from_record uuid not null,
  to_record uuid not null,
  kind text not null,
  primary key (org_id, from_record, to_record, kind),
  foreign key (org_id, from_record) references app.crm_records (org_id, id) on delete cascade,
  foreign key (org_id, to_record) references app.crm_records (org_id, id) on delete cascade
);
create index on app.crm_links (org_id, to_record);

-- Blocking keys: candidate pairs come from equal keys, never from an n^2 scan.
create table app.record_keys (
  org_id uuid not null,
  record_id uuid not null,
  key_kind text not null,
  key_value text not null,
  primary key (org_id, record_id, key_kind, key_value),
  foreign key (org_id, record_id) references app.crm_records (org_id, id) on delete cascade
);
create index on app.record_keys (org_id, key_kind, key_value);

------------------------------------------------------------------------------
-- 3. Goals, runs, jobs
------------------------------------------------------------------------------

create table app.goals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.orgs (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  metric text not null,
  comparator text not null default 'gte' check (comparator in ('gte', 'lte')),
  target numeric not null,
  scope jsonb not null default '{}',
  autonomy smallint not null default 1 check (autonomy between 0 and 3),
  run_budget_usd numeric(12, 4) not null default 1 check (run_budget_usd >= 0),
  cadence text not null default 'daily' check (cadence in ('manual', 'hourly', 'daily', 'weekly')),
  status text not null default 'active' check (status in ('draft', 'active', 'met', 'paused', 'archived')),
  owner_id uuid not null references auth.users (id),
  due_on date,
  created_at timestamptz not null default now(),
  unique (org_id, id)
);

create table app.metric_points (
  org_id uuid not null references app.orgs (id) on delete cascade,
  metric text not null,
  segment text not null default '',
  measured_at timestamptz not null,
  numerator numeric not null,
  denominator numeric not null check (denominator >= 0),
  primary key (org_id, metric, segment, measured_at)
);

create table app.swarm_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.orgs (id) on delete cascade,
  goal_id uuid,
  trigger text not null default 'manual' check (trigger in ('manual', 'schedule', 'incident', 'chat')),
  requested_by uuid references auth.users (id),
  status text not null default 'queued'
    check (status in ('queued', 'planning', 'running', 'waiting', 'succeeded', 'stopped', 'failed')),
  stop_reason text,
  plan jsonb,
  budget_usd numeric(12, 4) not null check (budget_usd >= 0),
  spent_usd numeric(12, 4) not null default 0 check (spent_usd >= 0),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, goal_id) references app.goals (org_id, id) on delete cascade
);
create index on app.swarm_runs (org_id, created_at desc);

-- The queue is an ordinary table: a job and the state change that caused it
-- commit together, and it behaves the same on Supabase and Cloud SQL.
create table app.jobs (
  id bigint generated always as identity primary key,
  org_id uuid not null references app.orgs (id) on delete cascade,
  run_id uuid,
  kind text not null,
  payload jsonb not null default '{}',
  dedupe_key text,
  priority smallint not null default 100,
  status text not null default 'ready' check (status in ('ready', 'running', 'done', 'dead')),
  run_after timestamptz not null default now(),
  attempts smallint not null default 0,
  max_attempts smallint not null default 5,
  lease_token uuid,
  leased_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  foreign key (org_id, run_id) references app.swarm_runs (org_id, id) on delete cascade
);
create index jobs_claimable on app.jobs (priority, run_after, id) where status in ('ready', 'running');
create unique index jobs_dedupe on app.jobs (org_id, kind, dedupe_key)
  where dedupe_key is not null and status in ('ready', 'running');

create table app.agent_steps (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  run_id uuid not null,
  agent text not null,
  kind text not null check (kind in ('model', 'tool', 'decision', 'handoff', 'error')),
  summary text not null,
  detail jsonb not null default '{}',
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  created_at timestamptz not null default now(),
  foreign key (org_id, run_id) references app.swarm_runs (org_id, id) on delete cascade
);
create index on app.agent_steps (org_id, run_id, id);

create table app.monthly_spend (
  org_id uuid not null references app.orgs (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  spent_usd numeric(12, 4) not null default 0 check (spent_usd >= 0),
  primary key (org_id, month)
);

------------------------------------------------------------------------------
-- 4. Findings, proposals, approvals, changes
------------------------------------------------------------------------------

create table app.findings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.orgs (id) on delete cascade,
  run_id uuid,
  detector text not null,
  detector_version smallint not null default 1,
  fingerprint text not null,
  record_ids uuid[] not null default '{}',
  severity text not null check (severity in ('info', 'low', 'medium', 'high', 'critical')),
  evidence jsonb not null default '{}',
  status text not null default 'open' check (status in ('open', 'proposed', 'resolved', 'muted')),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, fingerprint),
  foreign key (org_id, run_id) references app.swarm_runs (org_id, id) on delete set null (run_id)
);
create index on app.findings (org_id, status, severity);

create table app.policies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.orgs (id) on delete cascade,
  name text not null,
  enabled boolean not null default false,
  op text not null check (op in ('update_fields', 'associate', 'reassign_owner')),
  object_type text not null,
  fields text[] not null default '{}',     -- the only fields this policy may touch
  min_confidence numeric(4, 3) not null default 0.95 check (min_confidence between 0.8 and 1),
  max_risk smallint not null default 20 check (max_risk between 0 and 40),
  daily_cap integer not null default 100 check (daily_cap between 1 and 10000),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  unique (org_id, id)
);

create table app.proposals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.orgs (id) on delete cascade,
  run_id uuid,
  finding_id uuid,
  connection_id uuid not null,
  object_type text not null,
  external_id text not null,               -- for a merge, the surviving record
  op text not null check (op in ('update_fields', 'merge', 'delete', 'associate', 'reassign_owner')),
  target jsonb not null default '{}',      -- merge: {"merge_ids": [...]}; associate: {"to": ..., "kind": ...}
  before jsonb not null,
  after jsonb not null,
  patch_hash text not null default '',     -- set by trigger; an approval names the hash it saw
  confidence numeric(4, 3) not null check (confidence between 0 and 1),
  risk smallint not null check (risk between 0 and 100),
  risk_reasons text[] not null default '{}',
  reversibility text not null check (reversibility in ('full', 'partial', 'none')),
  required_approvals smallint not null default 1 check (required_approvals between 1 and 2),
  rationale text not null,
  evidence jsonb not null default '[]',
  status text not null default 'pending' check (status in
    ('pending', 'approved', 'rejected', 'expired', 'superseded', 'applying', 'applied', 'verified', 'failed', 'rolled_back')),
  status_reason text,
  proposed_by_agent text,
  edited_by uuid references auth.users (id),
  supersedes uuid,
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now(),
  unique (org_id, id),
  check ((proposed_by_agent is null) <> (edited_by is null)),
  check ((edited_by is null) = (supersedes is null)),
  foreign key (org_id, run_id) references app.swarm_runs (org_id, id) on delete set null (run_id),
  foreign key (org_id, finding_id) references app.findings (org_id, id) on delete set null (finding_id),
  foreign key (org_id, connection_id) references app.connections (org_id, id) on delete cascade,
  foreign key (org_id, supersedes) references app.proposals (org_id, id)
);
create index on app.proposals (org_id, status, risk desc, created_at);
-- One live proposal per record and operation, so two agents cannot race.
create unique index proposals_one_live on app.proposals (org_id, connection_id, object_type, external_id, op)
  where status in ('pending', 'approved', 'applying');

create table app.approvals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  proposal_id uuid not null,
  kind text not null check (kind in ('human', 'policy')),
  decision text not null check (decision in ('approve', 'reject')),
  user_id uuid references auth.users (id),
  policy_id uuid,
  patch_hash text not null,
  reason text,
  created_at timestamptz not null default now(),
  check ((kind = 'human' and user_id is not null and policy_id is null)
      or (kind = 'policy' and policy_id is not null and user_id is null and decision = 'approve')),
  unique (proposal_id, user_id),
  foreign key (org_id, proposal_id) references app.proposals (org_id, id) on delete cascade,
  foreign key (org_id, policy_id) references app.policies (org_id, id)
);
create index on app.approvals (org_id, policy_id, created_at) where kind = 'policy';

create table app.changes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  proposal_id uuid not null,
  rollback_of uuid,
  rollback_request_id uuid,
  idempotency_key text not null,
  before jsonb not null,                   -- read from the CRM immediately before the write
  after jsonb not null,
  status text not null default 'started' check (status in ('started', 'succeeded', 'failed', 'unknown')),
  response jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (org_id, id),
  unique (org_id, idempotency_key),
  check ((rollback_of is null) = (rollback_request_id is null)),
  foreign key (org_id, proposal_id) references app.proposals (org_id, id) on delete cascade,
  foreign key (org_id, rollback_of) references app.changes (org_id, id)
);
create index on app.changes (org_id, proposal_id);

create table app.rollback_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  change_id uuid not null,
  requested_by uuid not null references auth.users (id),
  reason text not null check (char_length(reason) > 0),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (change_id),
  foreign key (org_id, change_id) references app.changes (org_id, id) on delete cascade
);
alter table app.changes add foreign key (org_id, rollback_request_id) references app.rollback_requests (org_id, id);

------------------------------------------------------------------------------
-- 5. Monitoring, chat, audit
------------------------------------------------------------------------------

create table app.monitors (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.orgs (id) on delete cascade,
  kind text not null,
  name text not null,
  config jsonb not null default '{}',
  enabled boolean not null default true,
  severity text not null default 'medium' check (severity in ('low', 'medium', 'high', 'critical')),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  unique (org_id, id)
);

create table app.incidents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  monitor_id uuid not null,
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  title text not null,
  evidence jsonb not null default '{}',
  opened_at timestamptz not null default now(),
  acknowledged_by uuid references auth.users (id),
  resolved_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, monitor_id) references app.monitors (org_id, id) on delete cascade
);
create unique index incidents_one_open on app.incidents (org_id, monitor_id) where status <> 'resolved';

create table app.conversations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.orgs (id) on delete cascade,
  user_id uuid not null references auth.users (id),
  title text not null default 'New conversation',
  visibility text not null default 'private' check (visibility in ('private', 'org')),
  created_at timestamptz not null default now(),
  unique (org_id, id)
);
create index on app.conversations (org_id, user_id, created_at desc);

create table app.messages (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  conversation_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  blocks jsonb not null,                   -- UI blocks (BUILD.md 9.4)
  api_content jsonb,                       -- the exact model turn, replayed unchanged
  created_at timestamptz not null default now(),
  foreign key (org_id, conversation_id) references app.conversations (org_id, id) on delete cascade
);
create index on app.messages (org_id, conversation_id, id);

-- No foreign key to orgs on purpose: the record outlives the thing it records.
create table app.audit_log (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  actor_kind text not null check (actor_kind in ('user', 'backend')),
  actor_id uuid,
  action text not null,
  subject_table text not null,
  subject_id text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on app.audit_log (org_id, id desc);

------------------------------------------------------------------------------
-- 6. Identity helpers (security definer, so policies never recurse)
------------------------------------------------------------------------------

create function private.my_orgs() returns setof uuid
language sql stable security definer set search_path = ''
as $$ select org_id from app.org_members where user_id = (select auth.uid()) $$;

create function private.my_orgs_as(roles text[]) returns setof uuid
language sql stable security definer set search_path = ''
as $$ select org_id from app.org_members where user_id = (select auth.uid()) and role = any (roles) $$;

create function private.current_org() returns uuid
language sql stable set search_path = ''
as $$ select nullif(current_setting('app.org_id', true), '')::uuid $$;

-- Postgres lets PUBLIC execute every new function. Each migration that adds one
-- to this schema must revoke that; the database tests fail if one is missed.
revoke execute on all functions in schema private from public;
grant execute on function private.my_orgs(), private.my_orgs_as(text[]) to authenticated;
grant execute on function private.current_org() to refinery_backend;

------------------------------------------------------------------------------
-- 7. Triggers: tenancy
------------------------------------------------------------------------------

create function private.on_org_created() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into app.org_members (org_id, user_id, role) values (new.id, new.created_by, 'owner');
  insert into app.org_settings (org_id) values (new.id);
  return null;
end $$;
create trigger org_created after insert on app.orgs for each row execute function private.on_org_created();

create function private.keep_an_owner() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') then
    -- Serialise owner changes per org, so two owners cannot both leave at once.
    perform 1 from app.orgs where id = old.org_id for update;
    -- No org row means the whole org is being deleted; let the cascade through.
    if found and not exists (
      select 1 from app.org_members
      where org_id = old.org_id and role = 'owner' and user_id <> old.user_id
    ) then
      raise exception 'an org must keep at least one owner' using errcode = 'check_violation';
    end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger keep_an_owner before update or delete on app.org_members
  for each row execute function private.keep_an_owner();

create function private.on_run_requested() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare s app.org_settings;
begin
  select * into strict s from app.org_settings where org_id = new.org_id;
  if s.kill_switch then
    raise exception 'agents are stopped for this org' using errcode = 'RF001';
  end if;
  if new.budget_usd > s.max_run_budget_usd then
    raise exception 'run budget is above the org limit' using errcode = 'RF002';
  end if;
  insert into app.jobs (org_id, run_id, kind, dedupe_key) values (new.org_id, new.id, 'run.plan', new.id::text);
  return null;
end $$;
create trigger run_requested after insert on app.swarm_runs for each row execute function private.on_run_requested();

------------------------------------------------------------------------------
-- 8. Triggers: the approval gate
------------------------------------------------------------------------------

create function private.on_proposal_insert() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  s app.org_settings;
  prior app.proposals;
begin
  select * into strict s from app.org_settings where org_id = new.org_id;
  if s.autonomy_ceiling < 1 then
    raise exception 'org is in observe-only mode' using errcode = 'RF003';
  end if;

  new.status := 'pending';
  new.status_reason := null;

  -- A person's edit replaces a pending proposal. It may change the values and
  -- nothing else, and it can never lower the recorded risk.
  if new.supersedes is not null then
    select * into strict prior from app.proposals
      where org_id = new.org_id and id = new.supersedes for update;
    if prior.status <> 'pending' then
      raise exception 'only a pending proposal can be edited' using errcode = 'RF004';
    end if;
    if (new.connection_id, new.object_type, new.external_id, new.op, new.target, new.before)
       is distinct from
       (prior.connection_id, prior.object_type, prior.external_id, prior.op, prior.target, prior.before) then
      raise exception 'an edit may change only the proposed values' using errcode = 'RF004';
    end if;
    new.run_id := prior.run_id;
    new.finding_id := prior.finding_id;
    new.risk := greatest(new.risk, prior.risk);
    new.reversibility := prior.reversibility;
    new.required_approvals := greatest(new.required_approvals, prior.required_approvals);
    new.expires_at := prior.expires_at;
    update app.proposals set status = 'superseded', status_reason = 'edited' where id = prior.id;
  end if;

  if s.two_person_rule and (new.risk >= 70 or new.reversibility = 'none') then
    new.required_approvals := 2;
  end if;

  new.patch_hash := encode(sha256(convert_to(jsonb_build_array(
    new.connection_id, new.object_type, new.external_id, new.op, new.target, new.before, new.after)::text, 'UTF8')), 'hex');
  return new;
end $$;
create trigger proposal_insert before insert on app.proposals
  for each row execute function private.on_proposal_insert();

create function private.on_proposal_update() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare approvals_held integer;
begin
  -- Everything except the status is frozen: what was approved is what runs.
  if to_jsonb(new) - 'status' - 'status_reason' - 'run_id' - 'finding_id'
     is distinct from
     to_jsonb(old) - 'status' - 'status_reason' - 'run_id' - 'finding_id' then
    raise exception 'a proposal is immutable' using errcode = 'RF005';
  end if;
  if new.status = old.status then return new; end if;

  if not (new.status = any (case old.status
    when 'pending'  then array['approved', 'rejected', 'expired', 'superseded']
    when 'approved' then array['applying', 'rejected', 'expired', 'superseded']
    when 'applying' then array['applied', 'failed', 'superseded']
    when 'failed'   then array['applying', 'superseded']
    when 'applied'  then array['verified', 'failed', 'rolled_back']
    when 'verified' then array['rolled_back']
    else array[]::text[] end)) then
    raise exception 'proposal cannot go from % to %', old.status, new.status using errcode = 'RF006';
  end if;

  if new.status in ('approved', 'applying') then
    select count(*) into approvals_held from app.approvals
      where proposal_id = new.id and decision = 'approve' and patch_hash = new.patch_hash;
    if approvals_held < new.required_approvals then
      raise exception 'proposal has % of % approvals', approvals_held, new.required_approvals using errcode = 'RF007';
    end if;
    if new.expires_at <= now() then
      raise exception 'approval window has passed' using errcode = 'RF008';
    end if;
  end if;
  return new;
end $$;
create trigger proposal_update before update on app.proposals
  for each row execute function private.on_proposal_update();

create function private.check_approval() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  p app.proposals;
  s app.org_settings;
  pol app.policies;
  used integer;
begin
  select * into strict p from app.proposals where org_id = new.org_id and id = new.proposal_id for update;
  select * into strict s from app.org_settings where org_id = new.org_id;

  if p.status <> 'pending' then
    raise exception 'proposal is %, not pending', p.status using errcode = 'RF009';
  end if;
  if p.expires_at <= now() then
    raise exception 'approval window has passed' using errcode = 'RF008';
  end if;
  if new.patch_hash <> p.patch_hash then
    raise exception 'this approval is for a different version of the change' using errcode = 'RF010';
  end if;

  if new.kind = 'human' then
    if not exists (select 1 from app.org_members where org_id = new.org_id and user_id = new.user_id
                   and role in ('owner', 'admin', 'approver')) then
      raise exception 'this person cannot approve' using errcode = 'RF011';
    end if;
    return new;
  end if;

  -- From here on: approval by policy. Every condition must hold. Locking the
  -- policy row makes the daily cap exact under concurrency.
  select * into strict pol from app.policies where org_id = new.org_id and id = new.policy_id for update;
  if s.kill_switch or s.autonomy_ceiling < 3 or not pol.enabled then
    raise exception 'automatic approval is off' using errcode = 'RF012';
  end if;
  if p.op <> pol.op or p.object_type <> pol.object_type
     or p.confidence < pol.min_confidence or p.risk > pol.max_risk
     or p.reversibility <> 'full' or p.required_approvals > 1
     or p.edited_by is not null
     or p.after = '{}'::jsonb
     or exists (select 1 from jsonb_object_keys(p.after) k where k <> all (pol.fields)) then
    raise exception 'proposal is outside the policy' using errcode = 'RF012';
  end if;
  select count(*) into used from app.approvals
    where org_id = new.org_id and policy_id = new.policy_id and kind = 'policy'
      and created_at > now() - interval '24 hours';
  if used >= pol.daily_cap then
    raise exception 'policy reached its daily cap' using errcode = 'RF013';
  end if;
  return new;
end $$;
create trigger check_approval before insert on app.approvals for each row execute function private.check_approval();

create function private.on_approval() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare held integer; needed integer;
begin
  if new.decision = 'reject' then
    update app.proposals set status = 'rejected', status_reason = new.reason where id = new.proposal_id;
    return null;
  end if;
  select count(*) into held from app.approvals where proposal_id = new.proposal_id and decision = 'approve';
  select required_approvals into needed from app.proposals where id = new.proposal_id;
  if held >= needed then
    update app.proposals set status = 'approved' where id = new.proposal_id;
    insert into app.jobs (org_id, kind, payload, dedupe_key, priority)
      values (new.org_id, 'change.apply', jsonb_build_object('proposal_id', new.proposal_id), new.proposal_id::text, 10);
  end if;
  return null;
end $$;
create trigger on_approval after insert on app.approvals for each row execute function private.on_approval();

create function private.check_change() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  p app.proposals;
  c app.connections;
  original app.changes;
begin
  select * into strict p from app.proposals where org_id = new.org_id and id = new.proposal_id for update;
  select * into strict c from app.connections where org_id = p.org_id and id = p.connection_id;
  if not c.write_enabled or c.status <> 'active' then
    raise exception 'writes are off for this connection' using errcode = 'RF014';
  end if;

  if new.rollback_of is not null then
    -- A rollback is a person's request, so it still works while agents are stopped.
    select * into strict original from app.changes where org_id = new.org_id and id = new.rollback_of;
    if original.proposal_id <> new.proposal_id or original.status <> 'succeeded'
       or not exists (select 1 from app.rollback_requests r
                      where r.id = new.rollback_request_id and r.change_id = original.id) then
      raise exception 'rollback does not match a requested, completed change' using errcode = 'RF015';
    end if;
    return new;
  end if;

  if (select kill_switch from app.org_settings where org_id = new.org_id) then
    raise exception 'agents are stopped for this org' using errcode = 'RF001';
  end if;
  if p.status <> 'applying' then
    raise exception 'proposal is %, not applying', p.status using errcode = 'RF016';
  end if;
  if new.after <> p.after then
    raise exception 'the write differs from what was approved' using errcode = 'RF016';
  end if;
  return new;
end $$;
create trigger check_change before insert on app.changes for each row execute function private.check_change();

create function private.on_rollback_requested() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into app.jobs (org_id, kind, payload, dedupe_key, priority)
    values (new.org_id, 'change.rollback', jsonb_build_object('rollback_request_id', new.id), new.id::text, 5);
  return null;
end $$;
create trigger rollback_requested after insert on app.rollback_requests
  for each row execute function private.on_rollback_requested();

------------------------------------------------------------------------------
-- 9. Triggers: audit
------------------------------------------------------------------------------

create function private.audit() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r jsonb := to_jsonb(coalesce(new, old));
  uid uuid := (select auth.uid());
begin
  insert into app.audit_log (org_id, actor_kind, actor_id, action, subject_table, subject_id, detail)
  values (
    coalesce(r ->> 'org_id', r ->> 'id')::uuid,
    case when uid is null then 'backend' else 'user' end,
    uid,
    lower(tg_op),
    tg_table_name,
    coalesce(r ->> 'id', r ->> 'user_id', r ->> 'domain', r ->> 'org_id'),
    case when tg_op = 'UPDATE' then (
      select coalesce(jsonb_object_agg(n.key, jsonb_build_array(to_jsonb(old) -> n.key, n.value)), '{}')
      from jsonb_each(to_jsonb(new)) n where n.value is distinct from to_jsonb(old) -> n.key)
    else r - 'token_hash' - 'secret_ref' - 'verification_token' end
  );
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['orgs', 'org_members', 'org_settings', 'org_domains', 'org_invites', 'connections',
                           'goals', 'policies', 'approvals', 'changes', 'rollback_requests', 'monitors'] loop
    execute format('create trigger audit after insert or update or delete on app.%I
                    for each row execute function private.audit()', t);
  end loop;
end $$;

create function private.refuse() returns trigger
language plpgsql set search_path = ''
as $$ begin raise exception '% is append-only', tg_table_name using errcode = 'RF017'; end $$;
create trigger append_only before update or delete on app.audit_log
  for each statement execute function private.refuse();

------------------------------------------------------------------------------
-- 10. Backend functions
------------------------------------------------------------------------------

-- Claims across orgs, so it runs as definer. The worker then sets app.org_id to
-- the returned org for everything else it does. The per-org cap is soft: two
-- simultaneous claims can overshoot it by one batch.
create function private.claim_jobs(kinds text[], batch integer, lease_seconds integer default 120)
returns table (id bigint, org_id uuid, run_id uuid, kind text, payload jsonb, attempts smallint, lease_token uuid)
language sql volatile security definer set search_path = ''
as $$
  with buried as (
    -- A worker that dies on its last attempt must not leave the job running for ever.
    update app.jobs j set status = 'dead', last_error = coalesce(j.last_error, 'lease expired on the last attempt')
    where j.status = 'running' and j.leased_until < now() and j.attempts >= j.max_attempts
  ), load as (
    select j.org_id, count(*) as running from app.jobs j
    where j.status = 'running' and j.leased_until >= now() group by j.org_id
  ), ranked as (
    select j.id, row_number() over (partition by j.org_id order by j.priority, j.run_after, j.id)
                 + coalesce(l.running, 0) as slot, s.max_concurrent_jobs
    from app.jobs j
    join app.org_settings s on s.org_id = j.org_id
    left join load l on l.org_id = j.org_id
    where j.kind = any (kinds) and j.attempts < j.max_attempts
      and ((j.status = 'ready' and j.run_after <= now()) or (j.status = 'running' and j.leased_until < now()))
      -- While agents are stopped, only reads, chat and a person's rollback still run.
      and (not s.kill_switch or j.kind in ('change.rollback', 'change.verify', 'crm.sync', 'run.measure', 'chat.turn'))
  ), picked as (
    select j.id from app.jobs j
    join ranked r on r.id = j.id and r.slot <= r.max_concurrent_jobs
    where j.status = 'ready' or (j.status = 'running' and j.leased_until < now())
    order by j.priority, j.run_after, j.id
    limit batch for update of j skip locked
  )
  update app.jobs j
     set status = 'running', attempts = j.attempts + 1, lease_token = gen_random_uuid(),
         leased_until = now() + make_interval(secs => lease_seconds)
    from picked where j.id = picked.id
  returning j.id, j.org_id, j.run_id, j.kind, j.payload, j.attempts, j.lease_token
$$;

-- Each returns false when the lease was lost: the caller must then stop.
create function private.extend_job(job bigint, token uuid, lease_seconds integer default 120) returns boolean
language sql volatile security definer set search_path = ''
as $$
  with u as (update app.jobs set leased_until = now() + make_interval(secs => lease_seconds)
             where id = job and lease_token = token and status = 'running' returning 1)
  select exists (select 1 from u)
$$;

create function private.finish_job(job bigint, token uuid) returns boolean
language sql volatile security definer set search_path = ''
as $$
  with u as (update app.jobs set status = 'done', leased_until = null
             where id = job and lease_token = token and status = 'running' returning 1)
  select exists (select 1 from u)
$$;

create function private.fail_job(job bigint, token uuid, message text, retryable boolean default true) returns boolean
language sql volatile security definer set search_path = ''
as $$
  with u as (
    update app.jobs set
      status = case when retryable and attempts < max_attempts then 'ready' else 'dead' end,
      run_after = now() + least(interval '1 hour', interval '5 seconds' * power(4, attempts - 1)) * (0.5 + random() / 2),
      leased_until = null, lease_token = null, last_error = left(message, 2000)
    where id = job and lease_token = token and status = 'running' returning 1)
  select exists (select 1 from u)
$$;

-- Reserve the worst case before a model call; settle to the real cost after.
create function private.reserve_spend(run uuid, amount numeric) returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
declare r app.swarm_runs; s app.org_settings; m date := date_trunc('month', now() at time zone 'UTC')::date;
begin
  if amount < 0 then raise exception 'amount must not be negative'; end if;
  select * into strict r from app.swarm_runs where id = run and org_id = private.current_org() for update;
  select * into strict s from app.org_settings where org_id = r.org_id;
  if s.kill_switch or r.spent_usd + amount > r.budget_usd then return false; end if;
  insert into app.monthly_spend (org_id, month) values (r.org_id, m) on conflict do nothing;
  update app.monthly_spend set spent_usd = spent_usd + amount
    where org_id = r.org_id and month = m and spent_usd + amount <= s.monthly_budget_usd;
  if not found then return false; end if;
  update app.swarm_runs set spent_usd = spent_usd + amount where id = run;
  return true;
end $$;

create function private.settle_spend(run uuid, reserved numeric, actual numeric) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare o uuid; m date := date_trunc('month', now() at time zone 'UTC')::date;
begin
  update app.swarm_runs set spent_usd = greatest(0, spent_usd - reserved + actual)
    where id = run and org_id = private.current_org() returning org_id into strict o;
  insert into app.monthly_spend (org_id, month, spent_usd) values (o, m, greatest(0, actual - reserved))
    on conflict (org_id, month) do update
    set spent_usd = greatest(0, app.monthly_spend.spent_usd - reserved + actual);
end $$;

-- The address comes from auth.users, never from the caller.
create function private.accept_invite(invite_token_hash text, uid uuid) returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare i app.org_invites;
begin
  update app.org_invites inv set accepted_at = now()
    from auth.users u
    where inv.token_hash = invite_token_hash and inv.accepted_at is null and inv.expires_at > now()
      and u.id = uid and u.email_confirmed_at is not null and lower(u.email) = inv.email
    returning inv.* into i;
  if not found then raise exception 'invite is not valid for this person' using errcode = 'RF018'; end if;
  insert into app.org_members (org_id, user_id, role) values (i.org_id, uid, i.role) on conflict do nothing;
  return i.org_id;
end $$;

create function private.join_by_domain(uid uuid) returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare o uuid;
begin
  insert into app.org_members (org_id, user_id, role)
    select d.org_id, u.id, d.auto_join_role
    from auth.users u join app.org_domains d on d.domain = split_part(lower(u.email), '@', 2)
    where u.id = uid and u.email_confirmed_at is not null and d.verified_at is not null
      -- Someone who was removed stays out until invited.
      and not exists (select 1 from app.audit_log a where a.org_id = d.org_id and a.action = 'delete'
                      and a.subject_table = 'org_members' and a.subject_id = u.id::text)
    on conflict do nothing returning org_id into o;
  return o;
end $$;

revoke execute on all functions in schema private from public;
grant execute on function
  private.claim_jobs(text[], integer, integer), private.extend_job(bigint, uuid, integer),
  private.finish_job(bigint, uuid), private.fail_job(bigint, uuid, text, boolean),
  private.reserve_spend(uuid, numeric), private.settle_spend(uuid, numeric, numeric),
  private.accept_invite(text, uuid), private.join_by_domain(uuid)
to refinery_backend;

------------------------------------------------------------------------------
-- 11. Row level security and grants. Default: nothing.
------------------------------------------------------------------------------

do $$
declare t text; col text;
begin
  for t in select tablename from pg_tables where schemaname = 'app' loop
    execute format('alter table app.%I enable row level security', t);
    col := case when t = 'orgs' then 'id' else 'org_id' end;
    execute format('create policy backend_scope on app.%I to refinery_backend
                    using (%I = (select private.current_org())) with check (%I = (select private.current_org()))', t, col, col);
    -- These have narrower read rules, below.
    if t not in ('org_invites', 'conversations', 'messages', 'jobs', 'audit_log') then
      execute format('create policy member_read on app.%I for select to authenticated
                      using (%I in (select private.my_orgs()))', t, col);
    end if;
  end loop;
end $$;

-- 11a. People ---------------------------------------------------------------

grant select on app.orgs, app.org_members, app.org_settings, app.crm_records, app.crm_links, app.record_keys,
  app.goals, app.metric_points, app.swarm_runs, app.agent_steps, app.monthly_spend, app.findings, app.policies,
  app.proposals, app.approvals, app.changes, app.rollback_requests, app.monitors, app.incidents,
  app.conversations, app.messages, app.audit_log, app.org_domains to authenticated;
grant select (id, org_id, email, role, invited_by, expires_at, accepted_at, created_at) on app.org_invites to authenticated;
grant select (id, org_id, provider, environment, display_name, external_account_id, status, write_enabled, scopes, created_at)
  on app.connections to authenticated;

-- Create an org by inserting with a client-made id and no RETURNING: the
-- creator becomes a member in an AFTER trigger, and only then can read it.
grant insert (id, name, slug, created_by), update (name) on app.orgs to authenticated;
create policy create_own on app.orgs for insert to authenticated with check (created_by = (select auth.uid()));
create policy admin_update on app.orgs for update to authenticated
  using (id in (select private.my_orgs_as(array['owner', 'admin'])));

grant insert (org_id, user_id, role), update (role), delete on app.org_members to authenticated;
-- New people arrive by invite or domain. Direct insert is for owners only.
create policy owner_insert on app.org_members for insert to authenticated
  with check (org_id in (select private.my_orgs_as(array['owner'])));
create policy owner_update on app.org_members for update to authenticated
  using (org_id in (select private.my_orgs_as(array['owner'])));
create policy admin_update on app.org_members for update to authenticated
  using (role <> 'owner' and org_id in (select private.my_orgs_as(array['admin'])))
  with check (role <> 'owner' and org_id in (select private.my_orgs_as(array['admin'])));
create policy remove_member on app.org_members for delete to authenticated
  using (user_id = (select auth.uid())
      or org_id in (select private.my_orgs_as(array['owner']))
      or (role <> 'owner' and org_id in (select private.my_orgs_as(array['admin']))));

grant update (timezone, autonomy_ceiling, two_person_rule, kill_switch, max_run_budget_usd, monthly_budget_usd,
              max_concurrent_jobs, record_retention_days) on app.org_settings to authenticated;
create policy admin_update on app.org_settings for update to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin'])));

grant insert (org_id, domain, auto_join_role), update (auto_join_role), delete on app.org_domains to authenticated;
create policy admin_insert on app.org_domains for insert to authenticated
  with check (org_id in (select private.my_orgs_as(array['owner', 'admin'])));
create policy admin_update on app.org_domains for update to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin'])));
create policy admin_delete on app.org_domains for delete to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin'])));

grant insert (id, org_id, email, role, token_hash, invited_by), delete on app.org_invites to authenticated;
create policy admin_read on app.org_invites for select to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin'])));
create policy admin_insert on app.org_invites for insert to authenticated
  with check (invited_by = (select auth.uid()) and org_id in (select private.my_orgs_as(array['owner', 'admin'])));
create policy admin_delete on app.org_invites for delete to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin'])));

grant update (display_name, write_enabled, status) on app.connections to authenticated;
create policy admin_update on app.connections for update to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin'])));

grant insert (id, org_id, title, metric, comparator, target, scope, autonomy, run_budget_usd, cadence, status, owner_id, due_on),
  update (title, comparator, target, scope, autonomy, run_budget_usd, cadence, status, owner_id, due_on) on app.goals to authenticated;
create policy operator_insert on app.goals for insert to authenticated
  with check (org_id in (select private.my_orgs_as(array['owner', 'admin', 'approver', 'operator'])));
create policy operator_update on app.goals for update to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin', 'approver', 'operator'])));

grant insert (id, org_id, kind, name, config, enabled, severity, created_by),
  update (name, config, enabled, severity) on app.monitors to authenticated;
create policy operator_insert on app.monitors for insert to authenticated
  with check (org_id in (select private.my_orgs_as(array['owner', 'admin', 'approver', 'operator'])));
create policy operator_update on app.monitors for update to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin', 'approver', 'operator'])));

grant update (status, acknowledged_by, resolved_at) on app.incidents to authenticated;
create policy operator_update on app.incidents for update to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin', 'approver', 'operator'])));

grant update (status) on app.findings to authenticated;
create policy operator_update on app.findings for update to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin', 'approver', 'operator'])));

grant insert (id, org_id, goal_id, trigger, requested_by, budget_usd) on app.swarm_runs to authenticated;
create policy operator_insert on app.swarm_runs for insert to authenticated
  with check (requested_by = (select auth.uid()) and trigger in ('manual', 'chat')
          and org_id in (select private.my_orgs_as(array['owner', 'admin', 'approver', 'operator'])));

grant insert (id, org_id, name, enabled, op, object_type, fields, min_confidence, max_risk, daily_cap, created_by),
  update (name, enabled, fields, min_confidence, max_risk, daily_cap) on app.policies to authenticated;
create policy admin_insert on app.policies for insert to authenticated
  with check (created_by = (select auth.uid()) and org_id in (select private.my_orgs_as(array['owner', 'admin'])));
create policy admin_update on app.policies for update to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin'])));

grant insert (id, org_id, connection_id, object_type, external_id, op, target, before, after, confidence, risk,
              risk_reasons, reversibility, rationale, evidence, edited_by, supersedes) on app.proposals to authenticated;
create policy approver_edit on app.proposals for insert to authenticated
  with check (edited_by = (select auth.uid()) and org_id in (select private.my_orgs_as(array['owner', 'admin', 'approver'])));

grant insert (id, org_id, proposal_id, kind, decision, user_id, patch_hash, reason) on app.approvals to authenticated;
create policy approver_decide on app.approvals for insert to authenticated
  with check (kind = 'human' and user_id = (select auth.uid())
          and org_id in (select private.my_orgs_as(array['owner', 'admin', 'approver'])));

grant insert (id, org_id, change_id, requested_by, reason) on app.rollback_requests to authenticated;
create policy admin_read on app.audit_log for select to authenticated
  using (org_id in (select private.my_orgs_as(array['owner', 'admin'])));

create policy approver_request on app.rollback_requests for insert to authenticated
  with check (requested_by = (select auth.uid()) and org_id in (select private.my_orgs_as(array['owner', 'admin', 'approver'])));

grant insert (id, org_id, user_id, title, visibility), update (title, visibility), delete on app.conversations to authenticated;
create policy read_own_or_shared on app.conversations for select to authenticated
  using (org_id in (select private.my_orgs()) and (user_id = (select auth.uid()) or visibility = 'org'));
create policy own_insert on app.conversations for insert to authenticated
  with check (user_id = (select auth.uid()) and org_id in (select private.my_orgs()));
create policy own_update on app.conversations for update to authenticated using (user_id = (select auth.uid()));
create policy own_delete on app.conversations for delete to authenticated using (user_id = (select auth.uid()));
create policy follows_conversation on app.messages for select to authenticated
  using (conversation_id in (select id from app.conversations));

-- 11b. The backend ----------------------------------------------------------
-- It cannot change settings, members, roles or policies, cannot turn writes on,
-- and cannot record a person's approval or a person's rollback request.

grant select on all tables in schema app to refinery_backend;
grant insert on app.connections, app.crm_records, app.crm_links, app.record_keys, app.metric_points, app.jobs,
  app.agent_steps, app.findings, app.proposals, app.approvals, app.changes, app.incidents, app.monitors,
  app.messages, app.swarm_runs to refinery_backend;
grant update on app.crm_records, app.metric_points, app.findings, app.incidents to refinery_backend;
grant update (status, scopes, secret_ref, sync_cursor) on app.connections to refinery_backend;
grant update (status, stop_reason, plan, finished_at) on app.swarm_runs to refinery_backend;
grant update (status, status_reason) on app.proposals to refinery_backend;
grant update (status, response, finished_at) on app.changes to refinery_backend;
grant update (status) on app.goals to refinery_backend;
grant update (verified_at) on app.org_domains to refinery_backend;
grant delete on app.crm_records, app.crm_links, app.record_keys to refinery_backend;

create policy backend_no_human_approval on app.approvals as restrictive for insert to refinery_backend
  with check (kind = 'policy');
create policy backend_connects_read_only on app.connections as restrictive for insert to refinery_backend
  with check (not write_enabled);
create policy backend_authors_as_agent on app.proposals as restrictive for insert to refinery_backend
  with check (edited_by is null);
