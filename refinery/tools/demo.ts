// The demo workspace. Everything in it is invented, including the history behind the charts.
import { randomUUID } from "node:crypto";
import type { createWorker } from "@refinery/worker";
import type postgres from "postgres";

export const PEOPLE = [
  { id: "00000000-0000-4000-8000-000000000001", email: "avery@halden.example", role: "owner", about: "Can change settings and approve" },
  { id: "00000000-0000-4000-8000-000000000002", email: "sam@halden.example", role: "approver", about: "Can approve and undo changes" },
  { id: "00000000-0000-4000-8000-000000000003", email: "jo@halden.example", role: "operator", about: "Can set goals and run checks, not approve" },
  { id: "00000000-0000-4000-8000-000000000004", email: "lee@halden.example", role: "viewer", about: "Can look" },
] as const;
export const ACCOUNT = "demo";
const ORG = "00000000-0000-4000-8000-0000000000aa", CONNECTION = "00000000-0000-4000-8000-0000000000bb";

export async function seedDemo(admin: postgres.Sql, worker: ReturnType<typeof createWorker>) {
  const [ready] = await admin`select 1 from app.metric_points where org_id = ${ORG} limit 1`;
  if (ready) return;
  for (const p of PEOPLE) await admin`insert into auth.users (id, email, email_confirmed_at) values (${p.id}, ${p.email}, now()) on conflict do nothing`;
  await admin`insert into app.orgs (id, name, slug, created_by) values (${ORG}, 'Halden Supply', 'halden-supply', ${PEOPLE[0].id}) on conflict do nothing`;
  for (const p of PEOPLE.slice(1)) await admin`insert into app.org_members (org_id, user_id, role) values (${ORG}, ${p.id}, ${p.role}) on conflict do nothing`;
  // Writes are on because this CRM is simulated. A real connection starts with them off.
  await admin`insert into app.connections (id, org_id, provider, environment, display_name, external_account_id, write_enabled) values (${CONNECTION}, ${ORG}, 'fake', 'sandbox', 'Simulated CRM', ${ACCOUNT}, true) on conflict do nothing`;
  for (const [title, metric, target] of [["Phones, countries and names in one format", "standard-values", 98], ["Every contact belongs to a company", "contact-linked", 95], ["One record per person", "unique-contacts", 99]] as const)
    await admin`insert into app.goals (id, org_id, title, metric, target, cadence, owner_id) select ${randomUUID()}, ${ORG}, ${title}, ${metric}, ${target}, 'daily', ${PEOPLE[2].id} where not exists (select 1 from app.goals where org_id = ${ORG} and metric = ${metric})`;
  // The first look: a real run over the simulated records.
  await admin`insert into app.swarm_runs (org_id, trigger, requested_by, budget_usd) values (${ORG}, 'manual', ${PEOPLE[2].id}, 1)`;
  await worker.drain(() => admin`update app.jobs set run_after = now() where status = 'ready'`);
  // Eight weeks of made-up drift that ends at the value just measured.
  const now = await admin<{ metric: string; numerator: number; denominator: number }[]>`select distinct on (metric) metric, numerator::float8, denominator::float8 from app.metric_points where org_id = ${ORG} order by metric, measured_at desc`;
  for (const [i, m] of now.entries()) for (let day = 1; day <= 56; day++) {
    const drift = (i % 2 ? 1 : -1) * day * 0.06 + Math.sin(day / 3 + i) * 0.7 * Math.min(1, day / 6), share = Math.min(0.995, Math.max(0.02, m.numerator / m.denominator + drift / 100));
    const denominator = Math.round(m.denominator * (1 - day * 0.002));
    await admin`insert into app.metric_points (org_id, metric, measured_at, numerator, denominator) values (${ORG}, ${m.metric}, now() - make_interval(days => ${day}), ${Math.round(share * denominator)}, ${denominator})`;
  }
}
