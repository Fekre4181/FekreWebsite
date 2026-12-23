#!/usr/bin/env bash
# Concurrency tests: separate connections, committed data. Called by db-test.sh,
# which provides a throwaway database through the PG* variables.
set -euo pipefail
echo "# races.sh"
q() { psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAILED: $1 (wanted $3, got $2)"; exit 1; fi; }
O=00000000-0000-0000-0000-0000000001; U=00000000-0000-0000-0000-0000000000; C=00000000-0000-0000-0000-000000000201
P=00000000-0000-0000-0000-000000000301; R=00000000-0000-0000-0000-000000000401
as_backend="select set_config('app.org_id', '${O}01', false); set role refinery_backend;"
q >/dev/null <<SQL
grant refinery_backend to postgres;
insert into auth.users (id, email, email_confirmed_at) select ('$U' || lpad(n::text, 2, '0'))::uuid, n || '@r.test', now() from generate_series(1, 3) n;
insert into app.orgs (id, name, slug, created_by) values ('${O}01', 'Race', 'race', '${U}01'), ('${O}02', 'Noisy', 'noisy', '${U}01');
insert into app.org_members (org_id, user_id, role) values ('${O}01', '${U}02', 'owner'), ('${O}01', '${U}03', 'approver');
update app.org_settings set two_person_rule = true, max_concurrent_jobs = 200 where org_id = '${O}01';
update app.org_settings set max_concurrent_jobs = 3 where org_id = '${O}02';
insert into app.connections (id, org_id, provider, display_name, external_account_id, write_enabled) values ('$C', '${O}01', 'fake', 'F', 'a', true);
insert into app.jobs (org_id, kind) select '${O}01', 'race.job' from generate_series(1, 160);
insert into app.jobs (org_id, kind, priority) select '${O}02', 'noisy.job', 1 from generate_series(1, 50);
insert into app.swarm_runs (id, org_id, budget_usd) values ('$R', '${O}01', 1);
insert into app.proposals (id, org_id, connection_id, object_type, external_id, op, before, after, confidence, risk, reversibility, rationale, proposed_by_agent)
  values ('$P', '${O}01', '$C', 'contact', 'e', 'merge', '{}', '{}', 1, 90, 'none', 'r', 'matcher');
SQL
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

for i in $(seq 1 16); do
  (for _ in 1 2 3 4 5; do q -c "$as_backend select 'job', id from private.claim_jobs(array['race.job'], 2)" | grep '^job' || true; done) > "$tmp/claim$i" &
done; wait
check "16 workers never share a job" "$(cat "$tmp"/claim* | sort | uniq -d | wc -l)" 0
check "16 workers claim every job" "$(cat "$tmp"/claim* | wc -l)" 160

for i in $(seq 1 20); do q -c "$as_backend select 'r', private.reserve_spend('$R', 0.1)" > "$tmp/spend$i" & done; wait
check "20 racing reservations of 0.10 fill a 1.00 budget exactly" "$(grep -h '^r|t' "$tmp"/spend* | wc -l)" 10

for n in 01 03; do
  q >/dev/null <<SQL &
begin; select set_config('request.jwt.claims', '{"sub": "$U$n"}', true); set local role authenticated;
insert into app.approvals (org_id, proposal_id, kind, decision, user_id, patch_hash) select org_id, id, 'human', 'approve', '$U$n', patch_hash from app.proposals;
select pg_sleep(0.3); commit;
SQL
done; wait
check "two people approving at once both count" "$(q -c "select status from app.proposals where id = '$P'")" approved
check "and the write is enqueued once" "$(q -c "select count(*) from app.jobs where kind = 'change.apply'")" 1

for n in 01 02; do
  q >/dev/null 2>&1 <<SQL &
begin; select set_config('request.jwt.claims', '{"sub": "$U$n"}', true); set local role authenticated;
delete from app.org_members where org_id = '${O}01' and user_id = '$U$n'; select pg_sleep(0.3); commit;
SQL
done; wait || true
check "two owners leaving at once leave one behind" "$(q -c "select count(*) from app.org_members where org_id = '${O}01' and role = 'owner'")" 1

check "a noisy org is held to its own limit" "$(q -c "$as_backend select 'n', id from private.claim_jobs(array['noisy.job'], 50)" | grep -c '^n')" 3
q -c "update app.jobs set leased_until = now() - interval '1 second' where kind = 'noisy.job' and status = 'running'"
check "an expired lease is claimable again" "$(q -c "$as_backend select 'n', attempts from private.claim_jobs(array['noisy.job'], 50)" | grep -c '^n|2')" 3
q -c "update app.jobs set leased_until = now() - interval '1 second', attempts = 5 where kind = 'noisy.job' and status = 'running'"
q -c "$as_backend select 1 from private.claim_jobs(array['noisy.job'], 1)" >/dev/null
check "a job whose worker died on the last attempt is buried" "$(q -c "select count(*) from app.jobs where status = 'dead'")" 3
