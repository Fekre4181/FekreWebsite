import type { CrmRecord, DetectContext, DraftFinding, DraftProposal, Evidence, Props, Value } from "@refinery/contracts";

export const empty = (v: Value | undefined): v is null | undefined => v == null || v === "" || (Array.isArray(v) && v.length === 0);
export const text = (v: Value | undefined): string => (v == null ? "" : String(v));
export const ref = (r: CrmRecord) => ({ connectionId: r.connectionId, objectType: r.objectType, externalId: r.externalId });
export const isOpenDeal = (r: CrmRecord) => r.objectType === "deal" && !text(r.props.stage).startsWith("closed");
export const nameOf = (r: Pick<CrmRecord, "props" | "externalId">) =>
  [r.props.first_name, r.props.last_name].map(text).filter(Boolean).join(" ") || text(r.props.name) || text(r.props.email) || `#${r.externalId}`;
export const today = (now: Date) => now.toISOString().slice(0, 10);

/** One finding about one record. The key makes it the same finding on every run. */
export const finding = (r: CrmRecord, severity: DraftFinding["severity"], evidence: Evidence[], also: CrmRecord[] = []): DraftFinding[] =>
  [{ records: [r, ...also], severity, evidence, key: `${r.connectionId}:${r.objectType}:${r.externalId}` }];

/** Only the fields that change, so that an unrelated edit in the CRM never blocks the fix. */
export function proposal(r: CrmRecord, op: DraftProposal["op"], after: Props, rest: Pick<DraftProposal, "confidence" | "rationale" | "evidence"> & { target?: Record<string, unknown>; before?: Props }): DraftProposal {
  const before: Props = rest.before ?? Object.fromEntries(Object.keys(after).map((k) => [k, r.props[k] ?? null]));
  return { ...ref(r), op, target: rest.target ?? {}, before, after, confidence: rest.confidence, rationale: rest.rationale, evidence: rest.evidence };
}
export const fieldLabel = (ctx: DetectContext, name: string) => ctx.fields.get(name)?.label ?? name;
