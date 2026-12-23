import { refusal } from "@refinery/contracts";
import { z } from "zod";
import { enqueue, job, type WorkerContext } from "../../job";
import { crmFor, landed, loadProposal, losersLeft, type ProposalRow, readTouched, refOf, sameValues } from "../../writes";

export default job({
  kind: "change.apply", payload: z.object({ proposal_id: z.uuid() }),
  async handle({ proposal_id }, ctx) {
    const p = await ctx.tx((sql) => loadProposal(sql, proposal_id));
    if (!p || !["approved", "applying"].includes(p.status)) return;
    const crm = crmFor(ctx, p);

    if (p.status === "applying") return resume(ctx, p, crm); // an earlier attempt died part way

    const [gate] = await ctx.tx((sql) => sql<{ ok: boolean }[]>`select private.releasable(${p.id}) as ok`);
    if (!gate!.ok) return; // approved, and waiting for someone to press Apply
    const now = await readTouched(crm, p), wanted = p.op === "merge" ? (p.target as { merge_ids: string[] }).merge_ids.length : 0;
    if (!now || !sameValues(now, p.before) || (await losersLeft(crm, p)) !== wanted) {
      await ctx.tx((sql) => sql`update app.proposals set status = 'superseded', status_reason = 'Someone changed this record in the CRM after the proposal was made, so nothing was written.' where id = ${p.id} and status = 'approved'`);
      return;
    }
    const key = `${p.id}:1`;
    try {
      await ctx.tx(async (sql) => {
        const moved = await sql`update app.proposals set status = 'applying' where id = ${p.id} and status = 'approved' returning id`;
        if (!moved.length) throw new Taken();
        await sql`insert into app.changes (org_id, proposal_id, idempotency_key, before, after) values (${ctx.orgId}, ${p.id}, ${key}, ${sql.json(now)}, ${sql.json(p.after)})`;
      });
    } catch (e) {
      if (e instanceof Taken) return;
      const no = refusal(e);
      if (!no) throw e;
      // Writes are off, or agents were stopped. It stays approved; turning writes on asks again.
      if (no.code === "RF001") throw e;
      await ctx.tx((sql) => sql`update app.proposals set status_reason = ${no.message} where id = ${p.id}`);
      return;
    }
    await write(ctx, p, crm, key, now);
  },
});
class Taken extends Error {}

async function write(ctx: WorkerContext, p: ProposalRow, crm: ReturnType<typeof crmFor>, key: string, before: ProposalRow["before"]) {
  const r = await crm.write({ op: p.op, ref: refOf(p), target: p.target, before, after: p.after, idempotencyKey: key });
  if (r.status === "succeeded") return settle(ctx, p, key, "yes", r.response);
  // No answer is not a failure. Look at the record before deciding anything.
  return settle(ctx, p, key, await landed(crm, p, before, p.after), { message: r.message });
}
async function resume(ctx: WorkerContext, p: ProposalRow, crm: ReturnType<typeof crmFor>) {
  const [change] = await ctx.tx((sql) => sql<{ idempotency_key: string; before: ProposalRow["before"]; status: string }[]>`select idempotency_key, before, status from app.changes where proposal_id = ${p.id} and rollback_of is null order by created_at desc limit 1`);
  if (!change || change.status !== "started") return;
  const state = await landed(crm, p, change.before, p.after);
  // Nothing was written, so write now, with the same key: a CRM that did get it will not do it twice.
  if (state === "no") return write(ctx, p, crm, change.idempotency_key, change.before);
  return settle(ctx, p, change.idempotency_key, state, { recovered: true });
}
async function settle(ctx: WorkerContext, p: ProposalRow, key: string, state: "yes" | "no" | "mixed", response: unknown) {
  await ctx.tx(async (sql) => {
    const status = state === "yes" ? "succeeded" : state === "no" ? "failed" : "unknown";
    const [c] = await sql<{ id: string }[]>`update app.changes set status = ${status}, response = ${sql.json(response as never)}, finished_at = now() where idempotency_key = ${key} and status = 'started' returning id`;
    if (!c) return;
    const message = (response as { message?: string }).message ?? "";
    await sql`update app.proposals set status = ${state === "yes" ? "applied" : "failed"}, status_reason = ${state === "yes" ? null : state === "no" ? `Nothing was written. ${message}` : "The CRM holds neither the old value nor the new one. Please check this record."} where id = ${p.id}`;
    if (state === "yes") await enqueue(sql, ctx.orgId, "change.verify", { change_id: c.id }, { dedupe: c.id, delaySeconds: ctx.verifyDelaySeconds });
    else if (p.finding_id) await sql`update app.findings set status = 'open' where id = ${p.finding_id}`;
  });
}
