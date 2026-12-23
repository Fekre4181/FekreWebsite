import { type DraftProposal, type FieldSpec, Plan, type Severity } from "@refinery/contracts";
import { connectorFor, type ConnectionRow } from "@refinery/connectors";
import { context, detectors, fixers, scoreRisk } from "@refinery/core";
import { records, type Sql } from "@refinery/db";
import { z } from "zod";
import { job, step, type WorkerContext } from "../../job";

const CHUNK = 250;
export default job({
  kind: "run.scan", payload: z.object({ shard: z.number().int(), of: z.number().int() }),
  async handle({ shard, of }, ctx) {
    const runId = ctx.runId!;
    const loaded = await ctx.tx(async (sql) => {
      const [run] = await sql<{ plan: unknown }[]>`select plan from app.swarm_runs where id = ${runId}`;
      const plan = Plan.parse(run!.plan), types = plan.scopes.map((s) => s.objectType);
      const mine = await records.loadShard(sql, types, shard, of);
      const conns = await sql<ConnectionRow[]>`select id, provider, external_account_id from app.connections`;
      return { plan, mine, near: await records.loadNeighbours(sql, mine), conns: new Map(conns.map((c) => [c.id, c])) };
    });
    const now = ctx.now(), chosen = detectors.filter((d) => loaded.plan.detectors.includes(d.id));
    const crm = new Map([...loaded.conns].map(([id, c]) => [id, connectorFor(c, ctx.crm)]));
    const fields = new Map<string, Map<string, FieldSpec>>();
    for (const r of loaded.mine) { const k = `${r.connectionId}:${r.objectType}`; if (!fields.has(k)) fields.set(k, new Map((await crm.get(r.connectionId)!.fields(r.objectType)).map((f) => [f.name, f]))); }

    const items: Item[] = [];
    for (const record of loaded.mine) {
      const c = context(now, fields.get(`${record.connectionId}:${record.objectType}`)!, loaded.near);
      for (const d of chosen) if (d.objects.includes(record.objectType)) for (const f of d.detect(record, c)) {
        const drafts = fixers.filter((x) => x.detector === d.id).flatMap((x) => x.fix(f, c));
        items.push({ detector: d.id, version: d.version, fingerprint: `${d.id}:${f.key}`, recordIds: f.records.map((r) => r.id), severity: f.severity, evidence: f.evidence,
          drafts: drafts.map((p) => ({ ...p, ...scoreRisk(p, record, c, crm.get(p.connectionId)!.capabilities.reversibility[p.op]) })) });
      }
    }
    let proposed = 0;
    for (let i = 0; i < items.length; i += CHUNK) {
      ctx.signal.throwIfAborted();
      proposed += await ctx.tx((sql) => save(sql, ctx, runId, items.slice(i, i + CHUNK)));
    }
    await ctx.tx(async (sql) => {
      await records.closeFindings(sql, sql`f.detector = any(${loaded.plan.detectors}) and f.record_ids[1] = any(${loaded.mine.map((r) => r.id)}) and f.fingerprint <> all(${items.map((i) => i.fingerprint)})`);
      await step(sql, ctx, runId, "scanner", "decision", `Checked ${loaded.mine.length} records and found ${items.length} problems. ${proposed} have a clear fix.`, { checked: loaded.mine.length, found: items.length, proposed });
    });
  },
});

type Draft = DraftProposal & { score: number; reasons: string[]; reversibility: string };
interface Item { detector: string; version: number; fingerprint: string; recordIds: string[]; severity: z.infer<typeof Severity>; evidence: unknown; drafts: Draft[] }

/** Returns how many of these findings have a proposal that is live now. */
async function save(sql: Sql, ctx: WorkerContext, runId: string, items: Item[]): Promise<number> {
  const rows = await sql<{ id: string; fingerprint: string }[]>`insert into app.findings (org_id, run_id, detector, detector_version, fingerprint, record_ids, severity, evidence)
    select ${ctx.orgId}, ${runId}, x.detector, x.version, x.fingerprint, array(select jsonb_array_elements_text(x."recordIds")::uuid), x.severity, x.evidence
    from jsonb_to_recordset(${sql.json(items.map(({ drafts: _, ...i }) => i) as never)}) as x(detector text, version int, fingerprint text, "recordIds" jsonb, severity text, evidence jsonb)
    on conflict (org_id, fingerprint) do update set run_id = excluded.run_id, last_seen_at = now(), evidence = excluded.evidence, severity = excluded.severity, record_ids = excluded.record_ids,
      status = case when app.findings.status = 'resolved' then 'open' else app.findings.status end
    returning id, fingerprint`;
  const idOf = new Map(rows.map((r) => [r.fingerprint, r.id])), [settings] = await sql<{ autonomy_ceiling: number }[]>`select autonomy_ceiling from app.org_settings`;
  if (settings!.autonomy_ceiling < 1) return 0; // observe only
  let live = 0;
  for (const item of items) for (const p of item.drafts) {
    const same = sql`connection_id = ${p.connectionId} and object_type = ${p.objectType} and external_id = ${p.externalId} and op = ${p.op}`;
    const findingId = idOf.get(item.fingerprint)!;
    // A person already said no to exactly this, or undid it. Asking again would be nagging.
    const [no] = await sql`select 1 from app.proposals where ${same} and after = ${sql.json(p.after)} and target = ${sql.json(p.target as never)} and status in ('rejected', 'rolled_back') limit 1`;
    if (no) { await sql`update app.findings set status = 'muted' where id = ${findingId}`; continue; }
    const [current] = await sql<{ id: string; status: string; finding_id: string; fresh: boolean }[]>`select id, status, finding_id, (before = ${sql.json(p.before)} and after = ${sql.json(p.after)}) as fresh from app.proposals
      where ${same} and status in ('pending', 'approved', 'applying') for update`;
    if (current) {
      const ours = current.finding_id === findingId;
      if (!ours) continue; // another fix for this record is waiting; this one is found again on the next run
      if (current.status !== "pending" || current.fresh) { live++; continue; }
      await sql`update app.proposals set status = 'superseded', status_reason = 'the record changed' where id = ${current.id}`;
    }
    const [made] = await sql<{ id: string; patch_hash: string }[]>`insert into app.proposals (org_id, run_id, finding_id, connection_id, object_type, external_id, op, target, before, after, confidence, risk, risk_reasons, reversibility, rationale, evidence, proposed_by_agent)
      values (${ctx.orgId}, ${runId}, ${findingId}, ${p.connectionId}, ${p.objectType}, ${p.externalId}, ${p.op}, ${sql.json(p.target as never)}, ${sql.json(p.before)}, ${sql.json(p.after)}, ${p.confidence}, ${p.score}, ${p.reasons}, ${p.reversibility}, ${p.rationale}, ${sql.json(p.evidence as never)}, ${`fixer:${item.detector}`})
      returning id, patch_hash`;
    await sql`update app.findings set status = 'proposed' where id = ${findingId}`;
    live++;
    if (settings!.autonomy_ceiling >= 3) await tryPolicies(sql, ctx.orgId, p, made!);
  }
  return live;
}

/** Offers the change to each matching policy. The database checks every condition again and may refuse. */
async function tryPolicies(sql: Sql, orgId: string, p: Draft, made: { id: string; patch_hash: string }) {
  const policies = await sql<{ id: string }[]>`select id from app.policies where enabled and op = ${p.op} and object_type = ${p.objectType} and min_confidence <= ${p.confidence} and max_risk >= ${p.score} order by created_at`;
  for (const policy of policies) {
    const ok = await sql.savepoint((s) => s`insert into app.approvals (org_id, proposal_id, kind, decision, policy_id, patch_hash) values (${orgId}, ${made.id}, 'policy', 'approve', ${policy.id}, ${made.patch_hash})`)
      .then(() => true, (e: { code?: string }) => { if (e.code === "RF012" || e.code === "RF013") return false; throw e; });
    if (ok) return;
  }
}
