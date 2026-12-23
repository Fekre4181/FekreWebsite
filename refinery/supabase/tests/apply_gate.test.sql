-- The Apply press at level 1.
\set ON_ERROR_STOP on
\set QUIET on
begin;
grant refinery_backend to postgres;
create schema t; grant usage on schema t to public;
create function t.ok(cond boolean, name text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAILED: %', name; end if; raise notice 'ok   %', name; end $$;
create function t.code(cmd text) returns text language plpgsql as $$ begin execute cmd; return 'none'; exception when others then return sqlstate; end $$;
create function t.i(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000009' || lpad(n::text, 2, '0'))::uuid $$;
create function t.me(n int) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.i(n))::text, true); perform set_config('role', 'authenticated', true); end $$;
create function t.backend() returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', '', true); perform set_config('app.org_id', t.i(10)::text, true); perform set_config('role', 'refinery_backend', true); end $$;
insert into auth.users (id, email, email_confirmed_at) values (t.i(1), 'a@g.test', now()), (t.i(2), 'b@g.test', now());
insert into app.orgs (id, name, slug, created_by) values (t.i(10), 'Gate', 'gate', t.i(1));
insert into app.org_members (org_id, user_id, role) values (t.i(10), t.i(2), 'operator');
insert into app.connections (id, org_id, provider, display_name, external_account_id, write_enabled) values (t.i(20), t.i(10), 'fake', 'F', 'a', true);
insert into app.proposals (id, org_id, connection_id, object_type, external_id, op, before, after, confidence, risk, reversibility, rationale, proposed_by_agent)
  values (t.i(30), t.i(10), t.i(20), 'contact', 'e', 'update_fields', '{"a": null}', '{"a": 1}', 1, 5, 'full', 'r', 'fixer');
create function t.release(n int) returns text language sql as $$ select t.code(format('insert into app.releases (org_id, proposal_id, requested_by) values (%L, %L, %L)', t.i(10), t.i(30), t.i(n))) $$;
select t.me(1);
select t.ok(t.release(1) = 'RF007', 'an undecided change cannot be applied');
insert into app.approvals (org_id, proposal_id, kind, decision, user_id, patch_hash) select org_id, id, 'human', 'approve', t.i(1), patch_hash from app.proposals;
select t.backend();
select t.ok(not private.releasable(t.i(30)), 'at level 1 an approved change waits');
update app.proposals set status = 'applying';
select t.ok(t.code('insert into app.changes (org_id, proposal_id, idempotency_key, before, after) select org_id, id, ''k'', before, after from app.proposals') = 'RF019', 'the database refuses the write until someone presses Apply');
reset role; set local session_replication_role = replica; update app.proposals set status = 'approved'; set local session_replication_role = origin;
select t.me(2);
select t.ok(t.release(2) = '42501', 'an operator cannot press Apply');
select t.me(1);
select t.ok(t.release(1) = 'none', 'an approver can');
select t.backend();
select t.ok(private.releasable(t.i(30)), 'then it may be written');
select t.ok((select count(*) from app.jobs where kind = 'change.apply') = 2, 'and a fresh job is enqueued');
rollback;
\echo ALL PASSED
