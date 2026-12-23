import type { JobContext, JobKind } from "@refinery/contracts";
import type { ConnectorDeps } from "@refinery/connectors";
import type { Db, Sql } from "@refinery/db";
import type { z } from "zod";
import type { Copilot } from "./copilot";

export interface Deps {
  db: Db;
  crm: ConnectorDeps;
  now: () => Date;
  verifyDelaySeconds: number;
  copilot: Copilot | null;       // null: chat answers a fixed set of requests, and says so
}
export interface WorkerContext extends JobContext, Deps { tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T> }
export interface Job<P = unknown> { kind: JobKind; payload: z.ZodType<P>; handle(payload: P, ctx: WorkerContext): Promise<void> }
export const job = <P>(j: Job<P>) => j;

export interface Enqueue { runId?: string | null; dedupe?: string; delaySeconds?: number; priority?: number }
export async function enqueue(sql: Sql, orgId: string, kind: JobKind, payload: object, o: Enqueue = {}) {
  await sql`insert into app.jobs (org_id, run_id, kind, payload, dedupe_key, run_after, priority)
    values (${orgId}, ${o.runId ?? null}, ${kind}, ${sql.json(payload as never)}, ${o.dedupe ?? null}, now() + make_interval(secs => ${o.delaySeconds ?? 0}), ${o.priority ?? 100}) on conflict do nothing`;
}
/** Asks for one job covering everything up to now. Requests in the same window share it, and it waits for the window
 *  to end, so a change made while an earlier one is running is never missed. crm.sync measures when it is done. */
export async function soon(sql: Sql, orgId: string, kind: "run.measure" | "crm.sync", windowSeconds = 5) {
  const window = Math.floor(Date.now() / 1000 / windowSeconds);
  await enqueue(sql, orgId, kind, {}, { dedupe: `${kind}:${window}`, delaySeconds: (window + 1) * windowSeconds - Date.now() / 1000 });
}
export async function step(sql: Sql, ctx: WorkerContext, runId: string, agent: string, kind: "decision" | "handoff" | "error", summary: string, detail: object = {}) {
  await sql`insert into app.agent_steps (org_id, run_id, agent, kind, summary, detail) values (${ctx.orgId}, ${runId}, ${agent}, ${kind}, ${summary}, ${sql.json(detail as never)})`;
}
