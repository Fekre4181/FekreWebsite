import { z } from "zod";
import { enqueue, job, soon, step } from "../../job";
export default job({
  kind: "run.finish", payload: z.object({ check: z.number().int() }),
  async handle({ check }, ctx) {
    const runId = ctx.runId!;
    await ctx.tx(async (sql) => {
      const [scans] = await sql<{ open: number; dead: number }[]>`select count(*) filter (where status in ('ready', 'running')) as open, count(*) filter (where status = 'dead') as dead from app.jobs where run_id = ${runId} and kind = 'run.scan'`;
      if (scans!.open) return enqueue(sql, ctx.orgId, "run.finish", { check: check + 1 }, { runId, dedupe: `${runId}:${check + 1}`, delaySeconds: Math.min(check, 15) });
      const failed = scans!.dead > 0;
      if (failed) await step(sql, ctx, runId, "reporter", "error", `${scans!.dead} parts of the scan failed, so some records were not checked`);
      await sql`update app.swarm_runs set status = ${failed ? "failed" : "succeeded"}, stop_reason = ${failed ? "part of the scan failed" : null}, finished_at = now() where id = ${runId} and finished_at is null`;
      await soon(sql, ctx.orgId, "run.measure");
    });
  },
});
