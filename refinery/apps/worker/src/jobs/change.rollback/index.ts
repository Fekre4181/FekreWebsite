import type { Props } from "@refinery/contracts";
import { z } from "zod";
import { job, soon } from "../../job";
import { crmFor, landed, loadProposal, readTouched, refOf, sameValues } from "../../writes";

export default job({
  kind: "change.rollback", payload: z.object({ rollback_request_id: z.uuid() }),
  async handle({ rollback_request_id }, ctx) {
    const key = `rollback:${rollback_request_id}`;
    const found = await ctx.tx(async (sql) => {
      const [original] = await sql<{ id: string; proposal_id: string; before: Props; after: Props }[]>`select c.id, c.proposal_id, c.before, c.after from app.rollback_requests r join app.changes c on c.id = r.change_id where r.id = ${rollback_request_id}`;
      const [prior] = await sql<{ status: string }[]>`select status from app.changes where idempotency_key = ${key}`;
      return original && { original, prior, p: await loadProposal(sql, original.proposal_id) };
    });
    if (!found?.p || (found.prior && found.prior.status !== "started")) return;
    const { original, p } = found, crm = crmFor(ctx, p);
    const change = { op: p.op, ref: refOf(p), target: p.op === "associate" ? { ...p.target, id: null } : p.target, before: original.after, after: original.before, idempotencyKey: key };
    if (!found.prior) {
      const now = await readTouched(crm, p);
      await ctx.tx((sql) => sql`insert into app.changes (org_id, proposal_id, rollback_of, rollback_request_id, idempotency_key, before, after) values (${ctx.orgId}, ${p.id}, ${original.id}, ${rollback_request_id}, ${key}, ${sql.json(now ?? {})}, ${sql.json(original.before)})`);
      if (p.op === "merge" || p.op === "delete" || !now || !sameValues(now, original.after)) {
        const message = p.op === "merge" || p.op === "delete" ? "This CRM can't undo a merge or a delete." : "Someone changed this record after the fix, so undoing it would overwrite their work.";
        await ctx.tx((sql) => sql`update app.changes set status = 'failed', response = ${sql.json({ message })}, finished_at = now() where idempotency_key = ${key}`);
        return;
      }
    }
    const r = await crm.write(change);
    const state = r.status === "succeeded" ? "yes" : await landed(crm, p, original.after, original.before);
    await ctx.tx(async (sql) => {
      await sql`update app.changes set status = ${state === "yes" ? "succeeded" : state === "no" ? "failed" : "unknown"}, response = ${sql.json(("response" in r ? r.response : { message: r.message }) as never)}, finished_at = now() where idempotency_key = ${key}`;
      if (state !== "yes") return;
      await sql`update app.proposals set status = 'rolled_back' where id = ${p.id} and status in ('applied', 'verified')`;
      if (p.finding_id) await sql`update app.findings set status = 'muted' where id = ${p.finding_id}`;
    });
    await ctx.tx((sql) => soon(sql, ctx.orgId, "crm.sync"));
  },
});
