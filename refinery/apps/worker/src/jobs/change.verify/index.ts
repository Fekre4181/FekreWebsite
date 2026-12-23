import { z } from "zod";
import { job, soon } from "../../job";
import { crmFor, landed, loadProposal } from "../../writes";
import type { Props } from "@refinery/contracts";

/** Reads the record again a little later: a workflow in the CRM may have put the old value back. */
export default job({
  kind: "change.verify", payload: z.object({ change_id: z.uuid() }),
  async handle({ change_id }, ctx) {
    const found = await ctx.tx(async (sql) => {
      const [change] = await sql<{ id: string; proposal_id: string; before: Props; after: Props }[]>`select id, proposal_id, before, after from app.changes where id = ${change_id}`;
      return change && { change, p: await loadProposal(sql, change.proposal_id) };
    });
    if (!found?.p || found.p.status !== "applied") return;
    const { p, change } = found, state = await landed(crmFor(ctx, p), p, change.before, change.after);
    await ctx.tx(async (sql) => {
      if (state === "yes") {
        await sql`update app.proposals set status = 'verified' where id = ${p.id} and status = 'applied'`;
        if (p.finding_id) await sql`update app.findings set status = 'resolved' where id = ${p.finding_id}`;
      } else {
        await sql`update app.proposals set status = 'failed', status_reason = 'The new value did not stay. Something in the CRM changed it afterwards, often a workflow.' where id = ${p.id} and status = 'applied'`;
        const [m] = await sql<{ id: string }[]>`insert into app.monitors (org_id, kind, name, severity) select ${ctx.orgId}, 'write-reverted', 'Fixes that do not stay', 'high'
          where not exists (select 1 from app.monitors where kind = 'write-reverted') returning id`;
        const monitor = m ?? (await sql<{ id: string }[]>`select id from app.monitors where kind = 'write-reverted' limit 1`)[0]!;
        await sql`insert into app.incidents (org_id, monitor_id, severity, title, evidence) values (${ctx.orgId}, ${monitor.id}, 'high', 'A fix was changed back in the CRM', ${sql.json({ proposals: [p.id] })})
          on conflict (org_id, monitor_id) where status <> 'resolved' do update set evidence = jsonb_build_object('proposals', (app.incidents.evidence -> 'proposals') || excluded.evidence -> 'proposals')`;
      }
    });
    // One sync and one measurement for a whole batch.
    await ctx.tx((sql) => soon(sql, ctx.orgId, "crm.sync"));
  },
});
