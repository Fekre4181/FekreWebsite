\set ON_ERROR_STOP on
\set QUIET on
begin;
grant refinery_backend to postgres;
create schema t; grant usage on schema t to public;
create function t.ok(cond boolean, name text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAILED: %', name; end if; raise notice 'ok   %', name; end $$;
create function t.code(cmd text) returns text language plpgsql as $$ begin execute cmd; return 'none'; exception when others then return sqlstate; end $$;
create function t.i(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000008' || lpad(n::text, 2, '0'))::uuid $$;
create function t.me(n int) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.i(n))::text, true); perform set_config('role', 'authenticated', true); end $$;
create function t.backend() returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', '', true); perform set_config('app.org_id', t.i(10)::text, true); perform set_config('role', 'refinery_backend', true); end $$;
insert into auth.users (id, email, email_confirmed_at) values (t.i(1), 'a@c.test', now()), (t.i(2), 'b@c.test', now());
insert into app.orgs (id, name, slug, created_by) values (t.i(10), 'Chat', 'chat', t.i(1));
insert into app.org_members (org_id, user_id, role) values (t.i(10), t.i(2), 'viewer');
create function t.say(who text) returns text language sql as $$
  select t.code(format('insert into app.messages (org_id, conversation_id, role, blocks) values (%L, %L, %L, ''[]'')', t.i(10), t.i(30), who)) $$;

insert into auth.users (id, email) values (t.i(3), 'stranger@c.test');
select t.me(1);
select t.ok((select array_agg(email order by email) = array['a@c.test', 'b@c.test'] from private.directory()), 'a member sees colleagues and nobody else');
insert into app.conversations (id, org_id, user_id, visibility) values (t.i(30), t.i(10), t.i(1), 'org');
select t.ok(t.say('user') = 'none', 'a person can write in their own conversation');
select t.ok(t.say('assistant') = '42501', 'a person cannot write as Refinery');
select t.me(2);
select t.ok(t.say('user') = '42501', 'nor in a conversation shared with them');
select t.backend();
select t.ok((select count(*) from app.jobs where kind = 'chat.turn') = 1, 'one message makes one chat job');
select t.ok(t.say('assistant') = 'none' and (select count(*) from app.jobs where kind = 'chat.turn') = 1, 'an answer does not ask for another');

reset role; update app.org_settings set monthly_budget_usd = 1; select t.backend();
select t.ok(private.reserve_chat(0.8), 'chat can reserve');
select t.ok(not private.reserve_chat(0.5), 'but not past the month');
select private.settle_chat(0.8, 0.1);
select t.ok((select spent_usd = 0.1 from app.monthly_spend), 'settling keeps the real cost');

reset role;
insert into app.goals (id, org_id, title, metric, target, owner_id, cadence) values (t.i(40), t.i(10), 'G', 'm', 1, t.i(1), 'daily');
select t.backend();
select t.ok(private.tick() = 0, 'a goal nobody has run is not started for them');
reset role;
insert into app.swarm_runs (org_id, goal_id, budget_usd, status, created_at, finished_at) values (t.i(10), t.i(40), 1, 'succeeded', now() - interval '25 hours', now() - interval '25 hours');
select t.backend();
select t.ok(private.tick() = 1, 'a daily goal is due after a day');
select t.ok(private.tick() = 0, 'and is not started twice');
reset role; update app.org_settings set kill_switch = true; update app.swarm_runs set finished_at = now(), created_at = now() - interval '2 days';
select t.backend();
select t.ok(private.tick() = 0, 'nothing starts while agents are stopped');
rollback;
\echo ALL PASSED
