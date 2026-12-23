import type { FieldSpec } from "@refinery/contracts";
import { connectorFor, type ConnectionRow } from "@refinery/connectors";
import { context, metrics } from "@refinery/core";
import { records } from "@refinery/db";
import { z } from "zod";
import { job } from "../../job";

const SHARD = 1000;
export default job({
  kind: "run.measure", payload: z.object({}),
  async handle(_, ctx) {
    const types = [...new Set(metrics.flatMap((m) => m.objects))], now = ctx.now();
    const { total, conns } = await ctx.tx(async (sql) => ({ total: await records.countRecords(sql, types), conns: await sql<ConnectionRow[]>`select id, provider, external_account_id from app.connections` }));
    if (!total) return; // no data is not a score of zero
    const crm = new Map(conns.map((c) => [c.id, connectorFor(c, ctx.crm)])), fields = new Map<string, Map<string, FieldSpec>>();
    const sum = new Map(metrics.map((m) => [m.id, { numerator: 0, denominator: 0 }])), of = Math.ceil(total / SHARD);
    for (let shard = 0; shard < of; shard++) {
      ctx.signal.throwIfAborted();
      const { mine, near } = await ctx.tx(async (sql) => { const mine = await records.loadShard(sql, types, shard, of); return { mine, near: await records.loadNeighbours(sql, mine) }; });
      for (const r of mine) {
        const k = `${r.connectionId}:${r.objectType}`;
        if (!fields.has(k)) fields.set(k, new Map((await crm.get(r.connectionId)!.fields(r.objectType)).map((f) => [f.name, f])));
        const c = context(now, fields.get(k)!, near);
        for (const m of metrics) if (m.objects.includes(r.objectType)) { const v = m.add(r, c), s = sum.get(m.id)!; s.numerator += v.numerator; s.denominator += v.denominator; }
      }
    }
    await ctx.tx(async (sql) => {
      for (const [metric, s] of sum) if (s.denominator) await sql`insert into app.metric_points (org_id, metric, measured_at, numerator, denominator) values (${ctx.orgId}, ${metric}, ${now}, ${s.numerator}, ${s.denominator}) on conflict do nothing`;
      // A goal is met, or slips back, by measurement and never by someone saying so.
      for (const [metric, s] of sum) if (s.denominator) {
        const value = (100 * s.numerator) / s.denominator;
        await sql`update app.goals set status = case when (comparator = 'gte' and ${value}::numeric >= target) or (comparator = 'lte' and ${value}::numeric <= target) then 'met' else 'active' end where metric = ${metric} and status in ('active', 'met')`;
      }
    });
  },
});
