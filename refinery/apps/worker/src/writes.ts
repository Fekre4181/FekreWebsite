import type { Connector, Props, RecordRef, Value } from "@refinery/contracts";
import { connectorFor } from "@refinery/connectors";
import type { Sql } from "@refinery/db";
import type { WorkerContext } from "./job";

export interface ProposalRow {
  id: string; connection_id: string; object_type: string; external_id: string; op: "update_fields" | "merge" | "delete" | "associate" | "reassign_owner";
  target: Record<string, unknown>; before: Props; after: Props; status: string; finding_id: string | null; run_id: string | null; provider: string; external_account_id: string;
}
export const loadProposal = async (sql: Sql, id: string) => (await sql<ProposalRow[]>`select p.id, p.connection_id, p.object_type, p.external_id, p.op, p.target, p.before, p.after, p.status,
  p.finding_id, p.run_id, c.provider, c.external_account_id from app.proposals p join app.connections c on c.id = p.connection_id where p.id = ${id}`)[0];
export const refOf = (p: ProposalRow): RecordRef => ({ connectionId: p.connection_id, objectType: p.object_type, externalId: p.external_id });
export const crmFor = (ctx: WorkerContext, p: ProposalRow): Connector => connectorFor({ id: p.connection_id, provider: p.provider, external_account_id: p.external_account_id }, ctx.crm);

/** The touched values as the CRM has them now, or null when a record this change needs is gone. */
export async function readTouched(crm: Connector, p: ProposalRow): Promise<Props | null> {
  const ref = refOf(p), [record] = await crm.read([ref]);
  if (!record) return null;
  if (p.op === "associate") {
    const out: Props = {};
    for (const type of Object.keys(p.after)) out[type] = (await crm.linked(ref, type))[0] ?? null;
    return out;
  }
  return Object.fromEntries(Object.keys(p.after).map((k) => [k, record.props[k] ?? null]));
}
/** For a merge: how many of the losing records still exist. */
export async function losersLeft(crm: Connector, p: ProposalRow): Promise<number> {
  const ids = p.op === "merge" ? (p.target as { merge_ids: string[] }).merge_ids : [];
  return ids.length ? (await crm.read(ids.map((externalId) => ({ ...refOf(p), externalId })))).filter(Boolean).length : 0;
}
const norm = (v: Value | undefined) => (v == null || v === "" ? "null" : JSON.stringify(v));
export const sameValues = (a: Props, b: Props) => Object.keys({ ...a, ...b }).every((k) => norm(a[k]) === norm(b[k]));

/** Did the write land? "yes", "no", or "mixed" when the CRM holds neither the old values nor the new ones. */
export async function landed(crm: Connector, p: ProposalRow, before: Props, after: Props): Promise<"yes" | "no" | "mixed"> {
  const now = await readTouched(crm, p);
  if (!now) return "mixed";
  const left = await losersLeft(crm, p), merged = p.op === "merge" ? (left === 0 ? "yes" : "no") : null;
  if (sameValues(now, after) && merged !== "no") return "yes";
  return sameValues(now, before) && merged !== "yes" ? "no" : "mixed";
}
