import "server-only";
import type { Evidence, Plan, Props } from "@refinery/contracts";
import { detectors, fixers, metrics, nameOf } from "@refinery/core";
import type { Sql } from "@refinery/db";
import type { FlowCounts } from "@refinery/ui";
import type { Viewer } from "./session";

export interface Measure { id: string; title: string; definition: string; value: number | null; good: number; total: number; asOf: string | null; weekAgo: number | null; fixable: boolean; points: { at: string; value: number }[] }
export async function measures(sql: Sql, v: Viewer): Promise<Measure[]> {
  const rows = await sql<{ metric: string; measured_at: Date; numerator: number; denominator: number }[]>`select metric, measured_at, numerator, denominator from app.metric_points where org_id = ${v.orgId} and segment = '' and measured_at > now() - interval '90 days' order by measured_at`;
  return metrics.map((m) => {
    const mine = rows.filter((r) => r.metric === m.id && r.denominator > 0), last = mine.at(-1), value = (r: (typeof mine)[number]) => (100 * r.numerator) / r.denominator;
    const old = last && mine.findLast((r) => r.measured_at.getTime() <= last.measured_at.getTime() - 6.5 * 864e5);
    // One point a day, the latest, plus every point from the last day, so that today's work is visible.
    const byDay = new Map(mine.map((r) => [last && last.measured_at.getTime() - r.measured_at.getTime() < 864e5 ? r.measured_at.toISOString() : r.measured_at.toISOString().slice(0, 10), r]));
    return { id: m.id, title: m.title, definition: m.definition, value: last ? value(last) : null, good: last?.numerator ?? 0, total: last?.denominator ?? 0, asOf: last?.measured_at.toISOString() ?? null, weekAgo: old ? value(old) : null,
      fixable: m.helpedBy.some((d) => fixers.some((f) => f.detector === d)), points: [...byDay.values()].map((r) => ({ at: r.measured_at.toISOString(), value: value(r) })) };
  });
}

export interface Problem { detector: string; title: string; why: string; open: number; proposed: number; fixable: boolean }
export const problems = async (sql: Sql, v: Viewer): Promise<Problem[]> =>
  (await sql<{ detector: string; open: number; proposed: number }[]>`select detector, count(*) filter (where status = 'open') as open, count(*) filter (where status = 'proposed') as proposed from app.findings
    where org_id = ${v.orgId} and status in ('open', 'proposed') group by detector order by count(*) desc`).map((r) => { const d = detectors.find((x) => x.id === r.detector); return { ...r, title: d?.title ?? r.detector, why: d?.why ?? "", fixable: fixers.some((f) => f.detector === r.detector) }; });

export async function examples(sql: Sql, v: Viewer, detector: string) {
  return (await sql<{ id: string; props: Props; external_id: string; object_type: string; evidence: Evidence[]; status: string }[]>`select f.id, r.props, r.external_id, r.object_type, f.evidence, f.status from app.findings f join app.crm_records r on r.id = f.record_ids[1]
    where f.org_id = ${v.orgId} and f.detector = ${detector} and f.status in ('open', 'proposed') order by (f.status = 'open') desc, f.first_seen_at, f.id limit 200`).map((r) => ({ id: r.id, name: nameOf({ props: r.props, externalId: r.external_id }), objectType: r.object_type, evidence: r.evidence, open: r.status === "open" }));
}

export interface ProposalView {
  id: string; hash: string; name: string; objectType: string; externalId: string; op: string; target: { name?: string; keeps?: string; names?: string[]; merge_ids?: string[] }; before: Props; after: Props; confidence: number; risk: number; reasons: string[];
  reversibility: string; needs: number; has: number; rationale: string; evidence: Evidence[]; status: string; statusReason: string | null; detector: string | null; kind: string; released: boolean; provider: string; decidedByMe: boolean;
}
const kinds: Record<string, string> = { "value-nonstandard": "Format", "orphan-contact": "Company links", "duplicate-exact-email": "Duplicates", "company-no-domain": "Domains", "email-typo-domain": "Email typos" };
export async function proposals(sql: Sql, v: Viewer, status: "pending" | "approved" | "all", ids?: string[]): Promise<ProposalView[]> {
  const rows = await sql<(Record<string, never> & { id: string; patch_hash: string; props: Props | null; external_id: string; object_type: string })[]>`
    select p.*, r.props, f.detector, c.provider, private_has.n as has, private_has.mine, exists (select 1 from app.releases l where l.proposal_id = p.id) as released
    from app.proposals p join app.connections c on c.id = p.connection_id left join app.findings f on f.id = p.finding_id
      left join app.crm_records r on r.connection_id = p.connection_id and r.object_type = p.object_type and r.external_id = p.external_id
      cross join lateral (select count(*) filter (where decision = 'approve') as n, coalesce(bool_or(user_id = ${v.claims.sub}), false) as mine from app.approvals a where a.proposal_id = p.id) private_has
    where p.org_id = ${v.orgId} and ${status === "all" ? sql`true` : status === "pending" ? sql`p.status = 'pending' and p.expires_at > now()` : sql`p.status = 'approved'`} and ${ids ? sql`p.id = any(${ids})` : sql`true`}
    order by p.risk desc, f.detector, p.created_at, p.id limit 2000`;
  return rows.map((r: any) => ({ id: r.id, hash: r.patch_hash, name: r.props ? nameOf({ props: r.props, externalId: r.external_id }) : `#${r.external_id}`, objectType: r.object_type, externalId: r.external_id, op: r.op, target: r.target, before: r.before, after: r.after,
    confidence: r.confidence, risk: r.risk, reasons: r.risk_reasons, reversibility: r.reversibility, needs: r.required_approvals, has: r.has, rationale: r.rationale, evidence: r.evidence, status: r.status, statusReason: r.status_reason,
    detector: r.detector, kind: kinds[r.detector] ?? "Other", released: r.released, provider: r.provider === "fake" ? "The simulated CRM" : r.provider, decidedByMe: r.mine }));
}

export interface GoalView { id: string; title: string; metric: string; target: number; status: string; cadence: string; autonomy: number; lastRun: { id: string; status: string; at: string } | null }
export const goals = async (sql: Sql, v: Viewer): Promise<GoalView[]> =>
  (await sql<any[]>`select g.*, r.id as run_id, r.status as run_status, r.created_at as run_at from app.goals g left join lateral (select id, status, created_at from app.swarm_runs where goal_id = g.id order by created_at desc limit 1) r on true
    where g.org_id = ${v.orgId} and g.status <> 'archived' order by g.created_at, g.id`).map((g) => ({ id: g.id, title: g.title, metric: g.metric, target: g.target, status: g.status, cadence: g.cadence, autonomy: g.autonomy, lastRun: g.run_id ? { id: g.run_id, status: g.run_status, at: g.run_at.toISOString() } : null }));

export interface RunView { id: string; title: string; status: string; stopReason: string | null; trigger: string; at: string; finishedAt: string | null; spent: number; budget: number; plan: Plan | null; counts: FlowCounts; steps: { id: number; agent: string; kind: string; summary: string; at: string }[]; moving: boolean }
export async function runs(sql: Sql, v: Viewer, opts: { id?: string; limit?: number } = {}): Promise<RunView[]> {
  const rows = await sql<any[]>`select r.*, g.title as goal_title,
      (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) as n from app.proposals p where p.run_id = r.id group by status) x) as by_status,
      (select jsonb_build_object('checked', coalesce(sum((detail ->> 'checked')::int), 0), 'found', coalesce(sum((detail ->> 'found')::int), 0), 'proposed', coalesce(sum((detail ->> 'proposed')::int), 0)) from app.agent_steps s where s.run_id = r.id and s.agent = 'scanner') as scan
    from app.swarm_runs r left join app.goals g on g.id = r.goal_id where r.org_id = ${v.orgId} and ${opts.id ? sql`r.id = ${opts.id}` : sql`true`} order by r.created_at desc limit ${opts.limit ?? 20}`;
  const steps = opts.id && rows.length ? await sql<any[]>`select id, agent, kind, summary, created_at from app.agent_steps where run_id = ${opts.id} order by id limit 200` : [];
  return rows.map((r) => {
    const s = (...k: string[]) => k.reduce((n, x) => n + Number(r.by_status[x] ?? 0), 0);
    return { id: r.id, title: r.goal_title ?? "Full check of the CRM", status: r.status, stopReason: r.stop_reason, trigger: r.trigger, at: r.created_at.toISOString(), finishedAt: r.finished_at?.toISOString() ?? null, spent: r.spent_usd, budget: r.budget_usd, plan: r.plan,
      counts: { checked: r.scan.checked, found: r.scan.found, proposed: r.scan.proposed, approved: s("approved", "applying", "applied", "verified", "rolled_back"), applied: s("applied", "verified", "rolled_back"), verified: s("verified"), rejected: s("rejected"), undone: s("rolled_back") },
      steps: steps.map((x) => ({ id: x.id, agent: x.agent, kind: x.kind, summary: x.summary, at: x.created_at.toISOString() })), moving: !r.finished_at || s("applying", "applied") > 0 };
  });
}

export interface ChangeView { id: string; proposalId: string; at: string; name: string; objectType: string; op: string; target: ProposalView["target"]; before: Props; after: Props; status: string; proposalStatus: string; message: string | null; approvedBy: string[]; canUndo: boolean; undo: { by: string; reason: string; status: string | null; message: string | null } | null }
export async function changes(sql: Sql, v: Viewer): Promise<ChangeView[]> {
  const rows = await sql<any[]>`select c.*, p.op, p.object_type, p.external_id, p.target, p.status as proposal_status, p.status_reason, p.reversibility, r.props,
      (select array_agg(coalesce(d.email, 'a policy') order by a.created_at) from app.approvals a left join private.directory() d on d.org_id = a.org_id and d.user_id = a.user_id where a.proposal_id = p.id and a.decision = 'approve') as approvers,
      q.reason as undo_reason, ud.email as undo_by, u.status as undo_status, u.response as undo_response
    from app.changes c join app.proposals p on p.id = c.proposal_id left join app.crm_records r on r.connection_id = p.connection_id and r.object_type = p.object_type and r.external_id = p.external_id
      left join app.rollback_requests q on q.change_id = c.id left join private.directory() ud on ud.org_id = q.org_id and ud.user_id = q.requested_by left join app.changes u on u.rollback_of = c.id
    where c.org_id = ${v.orgId} and c.rollback_of is null order by c.created_at desc, c.id limit 200`;
  return rows.map((c) => ({ id: c.id, proposalId: c.proposal_id, at: c.created_at.toISOString(), name: c.props ? nameOf({ props: c.props, externalId: c.external_id }) : `#${c.external_id}`, objectType: c.object_type, op: c.op, target: c.target, before: c.before, after: c.after, status: c.status, proposalStatus: c.proposal_status,
    message: c.status_reason, approvedBy: (c.approvers ?? []).map(who), canUndo: c.reversibility !== "none" && c.status === "succeeded" && ["applied", "verified"].includes(c.proposal_status) && !c.undo_reason,
    undo: c.undo_reason ? { by: who(c.undo_by), reason: c.undo_reason, status: c.undo_status, message: c.undo_response?.message ?? null } : null }));
}
export const who = (email: string | null) => { const n = (email ?? "someone").split("@")[0]!; return n[0]!.toUpperCase() + n.slice(1); };

export async function shell(sql: Sql, v: Viewer) {
  const [s] = await sql<{ kill_switch: boolean; pending: number; ready: number; moving: boolean; incidents: number }[]>`select s.kill_switch,
      (select count(*) from app.proposals where org_id = s.org_id and status = 'pending' and expires_at > now()) as pending, (select count(*) from app.proposals p where p.org_id = s.org_id and p.status = 'approved' and not exists (select 1 from app.releases l where l.proposal_id = p.id)) as ready,
      (exists (select 1 from app.swarm_runs where org_id = s.org_id and finished_at is null) or exists (select 1 from app.proposals p where p.org_id = s.org_id and (p.status in ('applying', 'applied') or (p.status = 'approved' and exists (select 1 from app.releases l where l.proposal_id = p.id))))
        or exists (select 1 from app.rollback_requests q where q.org_id = s.org_id and not exists (select 1 from app.changes u where u.rollback_request_id = q.id and u.status <> 'started'))) as moving,
      (select count(*) from app.incidents where org_id = s.org_id and status <> 'resolved') as incidents from app.org_settings s where s.org_id = ${v.orgId}`;
  return s!;
}
export async function settings(sql: Sql, v: Viewer) {
  const [s] = await sql<{ autonomy_ceiling: number; two_person_rule: boolean; kill_switch: boolean; monthly_budget_usd: number; spent: number }[]>`select s.*, coalesce((select spent_usd from app.monthly_spend m where m.org_id = s.org_id order by month desc limit 1), 0) as spent from app.org_settings s where s.org_id = ${v.orgId}`;
  const connections = await sql<{ id: string; display_name: string; provider: string; status: string; write_enabled: boolean; environment: string; records: number }[]>`select c.id, c.display_name, c.provider, c.status, c.write_enabled, c.environment, (select count(*) from app.crm_records r where r.connection_id = c.id and r.deleted_at is null) as records from app.connections c where c.org_id = ${v.orgId} order by c.created_at`;
  const people = await sql<{ user_id: string; email: string; role: string }[]>`select m.user_id, d.email, m.role from app.org_members m join private.directory() d on d.org_id = m.org_id and d.user_id = m.user_id where m.org_id = ${v.orgId} order by m.created_at, d.email`;
  return { ...s!, connections: [...connections], people: [...people] };
}
export async function openIncidents(sql: Sql, v: Viewer) {
  return (await sql<{ id: string; title: string; opened_at: Date }[]>`select id, title, opened_at from app.incidents where org_id = ${v.orgId} and status <> 'resolved' order by opened_at desc limit 5`).map((i) => ({ id: i.id, title: i.title, at: i.opened_at.toISOString() }));
}
