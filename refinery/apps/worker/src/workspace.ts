import type { MetricView, Workspace } from "@refinery/agents";
import { detectors, fixers, metrics, nameOf } from "@refinery/core";
import type { WorkerContext } from "./job";

/** Reads only tables that every member of the workspace can read. */
export function workspace(ctx: WorkerContext): Workspace {
  return {
    metrics: () => ctx.tx(async (sql) => {
      const points = await sql<{ metric: string; measured_at: Date; numerator: number; denominator: number }[]>`select metric, measured_at, numerator, denominator from app.metric_points where segment = '' and measured_at > now() - interval '90 days' order by measured_at`;
      const [fake] = await sql`select 1 from app.connections where provider = 'fake' limit 1`;
      return metrics.map((m): MetricView => {
        const mine = points.filter((p) => p.metric === m.id && p.denominator > 0).map((p) => ({ at: p.measured_at.toISOString(), value: (100 * p.numerator) / p.denominator, p })), last = mine.at(-1);
        const old = last && mine.findLast((x) => x.p.measured_at.getTime() <= last.p.measured_at.getTime() - 6.5 * 864e5);
        return { id: m.id, title: m.title, unit: "percent", better: m.better, definition: m.definition, value: last?.value ?? null, good: last?.p.numerator ?? 0, total: last?.p.denominator ?? 0, asOf: last?.at ?? null,
          weekAgo: old?.value ?? null, fixable: m.helpedBy.some((d) => fixers.some((f) => f.detector === d)), points: mine.map(({ at, value }) => ({ at, value })), simulatedHistory: Boolean(fake) };
      });
    }),
    problems: () => ctx.tx(async (sql) => {
      const rows = await sql<{ detector: string; open: number; proposed: number }[]>`select detector, count(*) filter (where status = 'open') as open, count(*) filter (where status = 'proposed') as proposed from app.findings where status in ('open', 'proposed') group by detector order by count(*) desc`;
      return Promise.all(rows.map(async (r) => {
        const d = detectors.find((x) => x.id === r.detector), sample = await sql<{ props: never; external_id: string; object_type: string; evidence: { label: string; value: string }[] }[]>`select r.props, r.external_id, r.object_type, f.evidence from app.findings f join app.crm_records r on r.id = f.record_ids[1] where f.detector = ${r.detector} and f.status in ('open', 'proposed') order by f.id limit 5`;
        return { ...r, title: d?.title ?? r.detector, why: d?.why ?? "", examples: sample.map((s) => ({ name: nameOf({ props: s.props, externalId: s.external_id }), objectType: s.object_type, evidence: s.evidence.map((e) => `${e.label}: ${e.value}`).join("; ") })) };
      }));
    }),
    waiting: () => ctx.tx((sql) => sql<{ id: string; risk: number }[]>`select id, risk from app.proposals where status = 'pending' and expires_at > now() order by risk desc, created_at, id`),
    latestRun: () => ctx.tx(async (sql) => {
      const [r] = await sql<{ id: string; status: string; goal: string | null; plan: { summary?: string } | null; created_at: Date }[]>`select r.id, r.status, g.title as goal, r.plan, r.created_at from app.swarm_runs r left join app.goals g on g.id = r.goal_id order by r.created_at desc limit 1`;
      return r ? { id: r.id, status: r.status, goal: r.goal, summary: r.plan?.summary ?? "Planning", startedAt: r.created_at.toISOString() } : null;
    }),
    goals: () => ctx.tx((sql) => sql<{ title: string; metric: string; target: number; status: string }[]>`select title, metric, target, status from app.goals where status <> 'archived' order by created_at`),
  };
}
