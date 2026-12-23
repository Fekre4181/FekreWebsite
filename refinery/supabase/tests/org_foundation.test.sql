-- Behaviour tests for the org foundation. Run with tools/db-test.sh.
-- Everything happens in one transaction that is rolled back.
\set ON_ERROR_STOP on
\set QUIET on
begin;

-- On Supabase `postgres` is not a superuser and may not assume this role yet.
-- Name the role: "to current_user" crashes the server in the 17.6.1.063 image.
grant refinery_backend to postgres;
create schema t;
grant usage on schema t to public;
create function t.as_user(n int) returns void language plpgsql as $$
begin
  perform set_config('app.org_id', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', t.u(n))::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function t.as_backend(n int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('app.org_id', t.o(n)::text, true);
  perform set_config('role', 'refinery_backend', true);
end $$;
create function t.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function t.o(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid $$;
create function t.c(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000002' || lpad(n::text, 2, '0'))::uuid $$;
create function t.p(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000003' || lpad(n::text, 2, '0'))::uuid $$;
create function t.ok(cond boolean, name text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAILED: %', name; end if;
  raise notice 'ok   %', name;
end $$;
-- Runs as the caller's current role; passes only on the expected SQLSTATE.
create function t.fails(cmd text, code text, name text) returns void language plpgsql as $$
begin
  begin
    execute cmd;
  exception when others then
    if sqlstate = code then raise notice 'ok   %', name; return; end if;
    raise exception 'FAILED: % (wanted %, got % %)', name, code, sqlstate, sqlerrm;
  end;
  raise exception 'FAILED: % (nothing was raised)', name;
end $$;
create function t.touched(cmd text) returns bigint language plpgsql as $$
declare n bigint; begin execute cmd; get diagnostics n = row_count; return n; end $$;
-- Inserts a proposal as the backend.
create function t.propose(n int, op text, after jsonb, risk int, conf numeric, rev text) returns void language sql as $$
  insert into app.proposals (id, org_id, connection_id, object_type, external_id, op, before, after,
                             confidence, risk, reversibility, rationale, proposed_by_agent)
  values (t.p(n), t.o(1), t.c(1), 'contact', 'ext-' || n, op, '{"phone": "555"}', after, conf, risk, rev, 'because', 'normaliser')
$$;
create function t.approve(n int, usr int) returns void language sql as $$
  insert into app.approvals (org_id, proposal_id, kind, decision, user_id, patch_hash)
  select org_id, id, 'human', 'approve', t.u(usr), patch_hash from app.proposals where id = t.p(n)
$$;
create function t.write(n int, after jsonb default null) returns void language sql as $$
  insert into app.changes (org_id, proposal_id, idempotency_key, before, after)
  select org_id, id, 'k-' || n, before, coalesce(write.after, p.after) from app.proposals p where id = t.p(n)
$$;

create function t.auto(n int) returns void language sql as $$
  insert into app.approvals (org_id, proposal_id, kind, decision, policy_id, patch_hash)
  select org_id, id, 'policy', 'approve', t.p(90), patch_hash from app.proposals where id = t.p(n) $$;

-- 1 owner, 2 approver, 3 operator, 4 viewer, 5 owner of the other org, 6 and 7 outsiders
insert into auth.users (id, email, email_confirmed_at)
  select t.u(n), 'u' || n || '@' || case when n in (6, 7) then 'acme.test' else 'x.test' end,
         case when n = 7 then null else now() end from generate_series(1, 8) n;

\echo == structure
select t.ok(not exists (select 1 from pg_class c where relnamespace = 'app'::regnamespace and relkind = 'r' and not relrowsecurity),
  'every app table has row level security');
select t.ok(not exists (select 1 from pg_tables pt where schemaname = 'app' and not exists (
  select 1 from pg_policies pp where pp.schemaname = 'app' and pp.tablename = pt.tablename and 'refinery_backend' = any (pp.roles) and pp.permissive = 'PERMISSIVE')),
  'every app table scopes the backend to one org');
select t.ok(not exists (select 1 from pg_proc p where pronamespace = 'private'::regnamespace and has_function_privilege('anon', p.oid, 'execute')),
  'no private function is open to PUBLIC');
select t.ok(not exists (select 1 from pg_proc where pronamespace = 'private'::regnamespace
  and not coalesce(array_to_string(proconfig, ',') like 'search_path=%', false)), 'every private function pins search_path');
select t.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'app' and grantee in ('anon', 'PUBLIC')),
  'anon has no grants');
select t.ok(not (select rolbypassrls or rolsuper from pg_roles where rolname = 'refinery_backend'), 'the backend role obeys RLS');

\echo == org setup
select t.as_user(1);
insert into app.orgs (id, name, slug, created_by) values (t.o(1), 'Acme', 'acme', t.u(1));
select t.ok((select role from app.org_members where user_id = t.u(1)) = 'owner', 'the creator becomes owner');
select t.ok((select autonomy_ceiling = 1 and not kill_switch from app.org_settings), 'a new org starts at propose-only');
select t.fails($$insert into app.orgs (name, slug, created_by) values ('X', 'xxx', t.u(2))$$, '42501', 'nobody creates an org as someone else');
insert into app.org_members (org_id, user_id, role) values (t.o(1), t.u(2), 'approver'), (t.o(1), t.u(3), 'operator'), (t.o(1), t.u(4), 'viewer'), (t.o(1), t.u(8), 'admin');
select t.fails($$update app.org_members set role = 'admin' where user_id = t.u(1)$$, '23514', 'the last owner cannot step down');
select t.fails($$delete from app.org_members where user_id = t.u(1)$$, '23514', 'the last owner cannot leave');
select t.as_user(8);
select t.fails($$update app.org_members set role = 'owner' where user_id = t.u(8)$$, '42501', 'an admin cannot become owner');
select t.ok(t.touched($$delete from app.org_members where user_id = t.u(1)$$) = 0, 'an admin cannot remove an owner');
select t.as_user(5);
insert into app.orgs (id, name, slug, created_by) values (t.o(2), 'Other', 'other', t.u(5));

\echo == joining
select t.as_user(1);
insert into app.org_invites (org_id, email, role, token_hash, invited_by) values (t.o(1), 'u6@acme.test', 'operator', 'h1', t.u(1));
insert into app.org_domains (org_id, domain) values (t.o(1), 'acme.test');
select t.fails($$select token_hash from app.org_invites$$, '42501', 'invite token hashes are not readable');
select t.fails($$update app.org_domains set verified_at = now()$$, '42501', 'an admin cannot mark a domain verified');
select t.as_user(4);
select t.ok((select count(*) from app.org_invites) = 0, 'a viewer cannot see invites');
select t.as_backend(1);
select t.ok(private.join_by_domain(t.u(6)) is null, 'an unverified domain lets nobody in');
select t.fails($$select private.accept_invite('h1', t.u(5))$$, 'RF018', 'an invite works only for the invited address');
select t.ok(private.accept_invite('h1', t.u(6)) = t.o(1), 'the invited person joins');
select t.fails($$select private.accept_invite('h1', t.u(6))$$, 'RF018', 'an invite works once');
update app.org_domains set verified_at = now();
select t.ok(private.join_by_domain(t.u(7)) is null, 'an unconfirmed address does not auto-join');
select t.as_user(1);
delete from app.org_members where user_id = t.u(6);
select t.as_backend(1);
select t.ok(private.join_by_domain(t.u(6)) is null, 'a removed person does not auto-join again');

\echo == connections and tenancy
insert into app.connections (id, org_id, provider, display_name, external_account_id, secret_ref) values (t.c(1), t.o(1), 'fake', 'Fake', 'a1', 'vault:1');
select t.fails($$insert into app.connections (org_id, provider, display_name, external_account_id, write_enabled) values (t.o(1), 'fake', 'F', 'a9', true)$$, '42501', 'a connection starts read-only');
select t.fails($$update app.connections set write_enabled = true$$, '42501', 'the backend cannot turn writes on');
select t.fails($$insert into app.connections (org_id, provider, display_name, external_account_id) values (t.o(2), 'fake', 'F', 'a2')$$, '42501', 'the backend cannot write to another org');
insert into app.crm_records (org_id, connection_id, object_type, external_id, props) values (t.o(1), t.c(1), 'contact', 'ext-1', '{"phone": "555"}');
select t.as_backend(2);
select t.ok((select count(*) from app.crm_records) = 0, 'the backend sees one org at a time');
select t.fails($$insert into app.crm_records (org_id, connection_id, object_type, external_id) values (t.o(2), t.c(1), 'contact', 'z')$$, '23503', 'a row cannot point at another org''s connection');
select set_config('app.org_id', '', true);
select t.ok((select count(*) from app.orgs) = 0, 'a backend with no org set sees nothing');
select t.as_user(5);
select t.ok((select count(*) from app.crm_records) + (select count(*) from app.connections) = 0, 'members of another org see nothing');
select t.as_user(4);
select t.ok((select count(*) from app.crm_records) = 1, 'a viewer can read records');
select t.fails($$select secret_ref from app.connections$$, '42501', 'secret references are not readable');
select t.ok(t.touched($$update app.connections set write_enabled = true$$) = 0, 'a viewer cannot turn writes on');
select t.ok((select count(*) from app.audit_log) = 0, 'a viewer cannot read the audit log');

\echo == approval gate
select t.as_backend(1);
select t.propose(1, 'update_fields', '{"phone": "+15550001"}', 10, 0.99, 'full');
select t.fails($$select t.propose(1, 'update_fields', '{"phone": "x"}', 10, 0.99, 'full')$$, '23505', 'one live proposal per record and operation');
select t.fails($$update app.proposals set status = 'approved'$$, 'RF007', 'an agent cannot approve by setting the status');
select t.fails($$update app.proposals set status = 'applying'$$, 'RF006', 'an agent cannot skip approval');
select t.fails($$update app.proposals set after = '{}'$$, '42501', 'an agent cannot change a proposal');
select t.fails($$select t.approve(1, 1)$$, '42501', 'an agent cannot record a person''s approval');
select t.fails($$select t.write(1)$$, 'RF014', 'no write while the connection is read-only');
select t.as_user(1);
update app.connections set write_enabled = true;
update app.org_settings set autonomy_ceiling = 2;
select t.as_backend(1);
select t.fails($$select t.write(1)$$, 'RF016', 'no write before approval');
select t.as_user(3);
select t.fails($$select t.approve(1, 3)$$, 'RF011', 'an operator cannot approve');
select t.as_user(2);
select t.fails($$select t.approve(1, 1)$$, '42501', 'nobody approves as someone else');
select t.fails($$insert into app.approvals (org_id, proposal_id, kind, decision, user_id, patch_hash) values (t.o(1), t.p(1), 'human', 'approve', t.u(2), 'stale')$$, 'RF010', 'an approval must name the version it saw');
select t.approve(1, 2);
select t.ok((select status from app.proposals where id = t.p(1)) = 'approved', 'an approver approves');
select t.as_backend(1);
select t.ok((select count(*) from app.jobs where kind = 'change.apply') = 1, 'approval enqueues the write');
update app.proposals set status = 'applying' where id = t.p(1);
select t.fails($$select t.write(1, '{"phone": "other"}')$$, 'RF016', 'the write must equal what was approved');
select t.write(1);
select t.fails($$select t.write(1)$$, '23505', 'the same write cannot be recorded twice');
update app.changes set status = 'succeeded', finished_at = now();
update app.proposals set status = 'applied' where id = t.p(1);

\echo == edits, two people, rejection, expiry
select t.propose(2, 'merge', '{"name": "A"}', 80, 0.9, 'none');
select t.as_user(2);
insert into app.proposals (id, org_id, connection_id, object_type, external_id, op, before, after, confidence, risk, reversibility, rationale, edited_by, supersedes)
  select t.p(3), org_id, connection_id, object_type, external_id, op, before, '{"name": "B"}', 1, 0, 'full', 'my edit', t.u(2), id from app.proposals where id = t.p(2);
select t.ok((select risk = 80 and reversibility = 'none' and status = 'pending' from app.proposals where id = t.p(3))
        and (select status = 'superseded' from app.proposals where id = t.p(2)), 'an edit replaces the proposal and keeps its risk');
select t.fails($$insert into app.proposals (org_id, connection_id, object_type, external_id, op, before, after, confidence, risk, reversibility, rationale, edited_by, supersedes)
  select org_id, connection_id, object_type, 'ext-other', op, before, after, 1, 0, 'full', 'x', t.u(2), id from app.proposals where id = t.p(3)$$, 'RF004', 'an edit cannot move to another record');
select t.as_user(1);
update app.org_settings set two_person_rule = true;
select t.as_backend(1);
select t.propose(4, 'merge', '{"name": "A"}', 80, 0.9, 'none');
select t.as_user(2); select t.approve(4, 2);
select t.ok((select status from app.proposals where id = t.p(4)) = 'pending', 'one approval is not enough under the two-person rule');
select t.fails($$select t.approve(4, 2)$$, '23505', 'the same person cannot approve twice');
select t.as_user(1); select t.approve(4, 1);
select t.ok((select status from app.proposals where id = t.p(4)) = 'approved', 'a second person completes it');
select t.as_user(2);
insert into app.approvals (org_id, proposal_id, kind, decision, user_id, patch_hash, reason)
  select org_id, id, 'human', 'reject', t.u(2), patch_hash, 'wrong survivor' from app.proposals where id = t.p(3);
select t.ok((select status = 'rejected' and status_reason = 'wrong survivor' from app.proposals where id = t.p(3)), 'one rejection stops a proposal');
select t.as_backend(1);
insert into app.proposals (id, org_id, connection_id, object_type, external_id, op, before, after, confidence, risk, reversibility, rationale, proposed_by_agent, expires_at)
  values (t.p(5), t.o(1), t.c(1), 'contact', 'ext-5', 'update_fields', '{}', '{"a": 1}', 1, 1, 'full', 'r', 'x', now() - interval '1 minute');
select t.as_user(1);
select t.fails($$select t.approve(5, 1)$$, 'RF008', 'a stale proposal cannot be approved');

\echo == automatic approval
insert into app.policies (id, org_id, name, enabled, op, object_type, fields, daily_cap, created_by)
  values (t.p(90), t.o(1), 'Phones', true, 'update_fields', 'contact', '{phone}', 1, t.u(1));
select t.as_backend(1);
select t.propose(6, 'update_fields', '{"phone": "1"}', 10, 0.99, 'full');
select t.propose(7, 'update_fields', '{"phone": "1", "email": "e"}', 10, 0.99, 'full');
select t.propose(8, 'update_fields', '{"phone": "1"}', 10, 0.90, 'full');
select t.propose(9, 'update_fields', '{"phone": "1"}', 10, 0.99, 'full');
select t.propose(10, 'delete', '{}', 5, 0.99, 'full');
select t.fails($$select t.auto(6)$$, 'RF012', 'no automatic approval below autonomy level 3');
select t.as_user(1); update app.org_settings set autonomy_ceiling = 3; select t.as_backend(1);
select t.fails($$select t.auto(7)$$, 'RF012', 'a policy covers only its own fields');
select t.fails($$select t.auto(8)$$, 'RF012', 'a policy needs its confidence');
select t.fails($$select t.auto(10)$$, 'RF012', 'a delete is never automatic');
select t.auto(6);
select t.ok((select status from app.proposals where id = t.p(6)) = 'approved', 'a policy approves what it covers');
select t.fails($$select t.auto(9)$$, 'RF013', 'a policy stops at its daily cap');
select t.fails($$insert into app.policies (org_id, name, op, object_type, created_by) values (t.o(1), 'x', 'update_fields', 'contact', t.u(1))$$, '42501', 'an agent cannot write its own policy');
select t.fails($$update app.org_settings set autonomy_ceiling = 3$$, '42501', 'an agent cannot raise its autonomy');

\echo == kill switch and rollback
update app.proposals set status = 'applying' where id = t.p(6);
select t.as_user(1); update app.org_settings set kill_switch = true; select t.as_backend(1);
select t.fails($$select t.write(6)$$, 'RF001', 'the kill switch stops an approved write');
select t.as_user(3);
select t.fails($$insert into app.swarm_runs (org_id, requested_by, budget_usd) values (t.o(1), t.u(3), 1)$$, 'RF001', 'the kill switch stops new runs');
select t.fails($$insert into app.rollback_requests (org_id, change_id, requested_by, reason) select org_id, id, t.u(3), 'x' from app.changes$$, '42501', 'an operator cannot request a rollback');
select t.as_user(2);
insert into app.rollback_requests (id, org_id, change_id, requested_by, reason) select t.p(80), org_id, id, t.u(2), 'bad number' from app.changes;
select t.as_backend(1);
select t.ok((select array_agg(kind) from private.claim_jobs(array['change.apply', 'change.rollback'], 10)) = array['change.rollback'], 'while stopped, only the rollback is claimable');
insert into app.changes (org_id, proposal_id, rollback_of, rollback_request_id, idempotency_key, before, after)
  select org_id, proposal_id, id, t.p(80), 'rb-1', after, before from app.changes;
update app.proposals set status = 'rolled_back' where id = t.p(1);
select t.ok((select status from app.proposals where id = t.p(1)) = 'rolled_back', 'a requested rollback runs while agents are stopped');
select t.as_user(1); update app.org_settings set kill_switch = false;

\echo == runs, budgets, jobs
select t.as_user(4);
select t.fails($$insert into app.swarm_runs (org_id, requested_by, budget_usd) values (t.o(1), t.u(4), 1)$$, '42501', 'a viewer cannot start a run');
select t.as_user(3);
select t.fails($$insert into app.swarm_runs (org_id, requested_by, budget_usd) values (t.o(1), t.u(3), 6)$$, 'RF002', 'a run cannot exceed the org''s run limit');
insert into app.swarm_runs (id, org_id, requested_by, budget_usd) values (t.p(70), t.o(1), t.u(3), 1);
select t.as_backend(1);
select t.ok(private.reserve_spend(t.p(70), 0.7), 'spend inside the budget is reserved');
select t.ok(not private.reserve_spend(t.p(70), 0.4), 'spend beyond the budget is refused');
select private.settle_spend(t.p(70), 0.7, 0.1);
select t.ok((select spent_usd from app.swarm_runs where id = t.p(70)) = 0.1 and (select spent_usd from app.monthly_spend) = 0.1, 'settling records the real cost');
select t.fails($$update app.swarm_runs set spent_usd = 0$$, '42501', 'spend cannot be reset by hand');
create temp table claimed on commit drop as select * from private.claim_jobs(array['run.plan'], 10);
select t.ok((select count(*) from claimed) = 1, 'the run was enqueued with the insert');
select t.ok((select count(*) from private.claim_jobs(array['run.plan'], 10)) = 0, 'a leased job is not handed out twice');
select t.ok(not private.finish_job((select id from claimed), gen_random_uuid()), 'a worker without the lease cannot finish the job');
select t.ok(private.fail_job((select id from claimed), (select lease_token from claimed), 'boom'), 'a failure is recorded');
select t.ok((select status = 'ready' and run_after > now() from app.jobs where kind = 'run.plan'), 'a failed job waits before its retry');
select t.fails($$select private.reserve_spend(t.p(70), -1)$$, 'P0001', 'negative spend is refused');

\echo == chat and audit
select t.as_user(3);
insert into app.conversations (id, org_id, user_id) values (t.p(60), t.o(1), t.u(3));
select t.as_backend(1);
insert into app.messages (org_id, conversation_id, role, blocks) values (t.o(1), t.p(60), 'user', '[]');
select t.as_user(1);
select t.ok((select count(*) from app.messages) = 0, 'a private conversation is private, even from the owner');
select t.as_user(3); update app.conversations set visibility = 'org'; select t.as_user(4);
select t.ok((select count(*) from app.messages) = 1, 'a shared conversation is readable');
select t.as_user(1);
select t.ok((select count(*) from app.audit_log where subject_table = 'approvals' and actor_kind = 'user') = 4
        and (select count(*) from app.audit_log where subject_table = 'approvals' and actor_kind = 'backend') = 1, 'each decision is audited with who made it');
select t.ok((select count(*) from app.audit_log where detail::text like '%vault:1%') = 0, 'secrets stay out of the audit log');
select t.fails($$delete from app.audit_log$$, '42501', 'nobody can delete audit rows');
reset role;
select t.fails($$update app.audit_log set action = 'x'$$, 'RF017', 'not even the table owner can rewrite them');
delete from app.orgs where id = t.o(2);
select t.ok(not exists (select 1 from app.org_members where org_id = t.o(2)), 'an org with one owner can still be deleted');
select t.ok(exists (select 1 from app.audit_log where org_id = t.o(2) and action = 'delete'), 'the audit log outlives the org');
rollback;
\echo ALL PASSED
