import { Plan } from "@refinery/contracts";
import { detectors, metrics } from "@refinery/core";
import { records } from "@refinery/db";
import { z } from "zod";
import { enqueue, job, step } from "../../job";
import { activeConnections, syncConnection } from "../../sync";

const SHARD = 500, MAX_SHARDS = 100;
/** Planning is code while the work is code: a metric names the detectors whose fixes move it. No model is called. */
export default job({
  kind: "run.plan", payload: z.object({}),
  async handle(_, ctx) {
    const runId = ctx.runId!;
    const [run] = await ctx.tx((sql) => sql<{ status: string; metric: string | null; title: string | null }[]>`select r.status, g.metric, g.title from app.swarm_runs r left join app.goals g on g.id = r.goal_id where r.id = ${runId}`);
    if (!run || !["queued", "planning"].includes(run.status)) return;
    await ctx.tx((sql) => sql`update app.swarm_runs set status = 'planning' where id = ${runId}`);
    let arrived = 0;
    for (const c of await activeConnections(ctx)) arrived += await syncConnection(ctx, c);

    const metric = metrics.find((m) => m.id === run.metric);
    const chosen = detectors.filter((d) => !metric || metric.helpedBy.includes(d.id)), objects = [...new Set(chosen.flatMap((d) => d.objects))];
    await ctx.tx(async (sql) => {
      if (!chosen.length) {
        await step(sql, ctx, runId, "planner", "error", `Nothing here can move "${run.metric}" yet`);
        await sql`update app.swarm_runs set status = 'stopped', stop_reason = 'no detector helps this goal', finished_at = now() where id = ${runId}`;
        return;
      }
      const total = await records.countRecords(sql, objects), of = Math.min(MAX_SHARDS, Math.max(1, Math.ceil(total / SHARD)));
      const plan = Plan.parse({ summary: `Check ${total} records for ${chosen.length} kinds of problem and propose a fix where the evidence is clear.`, detectors: chosen.map((d) => d.id),
        scopes: objects.map((objectType) => ({ objectType })), shardSize: SHARD, agents: [], expectedRecords: total, stopWhen: "Every record in scope has been checked once." });
      await sql`update app.swarm_runs set status = 'running', plan = ${sql.json(plan as never)} where id = ${runId}`;
      await step(sql, ctx, runId, "planner", "decision", plan.summary, { arrived, shards: of });
      for (let shard = 0; shard < of; shard++) await enqueue(sql, ctx.orgId, "run.scan", { shard, of }, { runId, dedupe: `${runId}:${shard}` });
      await enqueue(sql, ctx.orgId, "run.finish", { check: 1 }, { runId, dedupe: `${runId}:1`, delaySeconds: 1 });
    });
  },
});
