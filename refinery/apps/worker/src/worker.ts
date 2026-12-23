import { randomUUID } from "node:crypto";
import type { Deps, Job, WorkerContext } from "./job";
import { registry } from "./jobs/registry.gen";

const LEASE = 120;
type Claimed = { id: number; org_id: string; run_id: string | null; kind: string; payload: unknown; attempts: number; lease_token: string };
const handlers = new Map<string, Job<any>>(registry.map((j) => [j.kind, j]));

export function createWorker(deps: Deps, opts: { concurrency?: number; idleMs?: number; log?: (line: object) => void } = {}) {
  const { db } = deps, concurrency = opts.concurrency ?? 6, log = opts.log ?? (() => {});
  const stopping = new AbortController(), active = new Set<Promise<void>>();

  async function run(j: Claimed) {
    const lost = new AbortController(), started = Date.now();
    const renew = setInterval(() => {
      db.withQueue((sql) => sql<{ ok: boolean }[]>`select private.extend_job(${j.id}, ${j.lease_token}, ${LEASE}) as ok`).then(([r]) => { if (!r?.ok) lost.abort(new Error("the lease was lost")); }, () => {});
    }, (LEASE / 3) * 1000);
    const ctx: WorkerContext = { ...deps, orgId: j.org_id, runId: j.run_id, attempt: j.attempts, signal: AbortSignal.any([lost.signal, stopping.signal]), tx: (fn) => db.withOrg(j.org_id, fn) };
    try {
      const h = handlers.get(j.kind)!;
      await h.handle(h.payload.parse(j.payload), ctx);
      await db.withQueue((sql) => sql`select private.finish_job(${j.id}, ${j.lease_token})`);
      log({ job: j.kind, id: j.id, ms: Date.now() - started });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      log({ job: j.kind, id: j.id, attempt: j.attempts, error: message });
      await db.withQueue((sql) => sql`select private.fail_job(${j.id}, ${j.lease_token}, ${message}, true)`).catch(() => {});
    } finally { clearInterval(renew); }
  }
  async function claim(room: number): Promise<Claimed[]> {
    return db.withQueue((sql) => sql<Claimed[]>`select * from private.claim_jobs(${[...handlers.keys()]}, ${room}, ${LEASE})`);
  }
  return {
    id: randomUUID(),
    /** Runs until stop(). */
    async start() {
      let ticked = 0;
      while (!stopping.signal.aborted) {
        try {
          if (Date.now() - ticked > 60_000) { ticked = Date.now(); await db.withQueue((sql) => sql`select private.tick()`); }
          const jobs = active.size < concurrency ? await claim(concurrency - active.size) : [];
          for (const j of jobs) { const p = run(j).finally(() => active.delete(p)); active.add(p); }
          if (!jobs.length) await new Promise((r) => setTimeout(r, opts.idleMs ?? 400));
        } catch (e) {
          log({ error: `cannot reach the database: ${e instanceof Error ? e.message : e}` });
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
      await Promise.allSettled(active);
    },
    stop() { stopping.abort(new Error("the worker is stopping")); },
    /** For tests: works until nothing is due, moving delayed jobs forward. */
    async drain(hurry: () => Promise<unknown>) {
      for (let quiet = 0; quiet < 2; ) {
        await hurry();
        const jobs = await claim(concurrency);
        quiet = jobs.length ? 0 : quiet + 1;
        await Promise.all(jobs.map(run));
      }
    },
  };
}
