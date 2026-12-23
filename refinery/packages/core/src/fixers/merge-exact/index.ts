import type { CrmRecord, Fixer, Props } from "@refinery/contracts";
import { empty, fieldLabel, nameOf, proposal, ref, text } from "../../shared";
const describe = (r: CrmRecord) => [nameOf(r), text(r.props.title), r.props.created_on ? `created ${text(r.props.created_on)}` : `record ${r.externalId}`].filter(Boolean).join(", ");

export default {
  detector: "duplicate-exact-email",
  fix(f, ctx) {
    const [keep, ...losers] = f.records;
    if (!keep || !losers.length) return [];
    // Same address but different surnames is often a shared mailbox, so a person decides.
    const surname = (s: unknown) => String(s ?? "").trim().toLowerCase();
    if (losers.some((l) => surname(l.props.last_name) !== surname(keep.props.last_name))) return [];
    const after: Props = {}, lost: string[] = [];
    for (const field of ctx.fields.values()) for (const l of losers) {
      const v = l.props[field.name];
      if (empty(v) || !field.writable) continue;
      if (empty(keep.props[field.name]) && empty(after[field.name])) after[field.name] = v;
      else if (text(keep.props[field.name] ?? after[field.name]).trim().toLowerCase() !== text(v).trim().toLowerCase()) lost.push(`${fieldLabel(ctx, field.name)}: ${text(v)}`);
    }
    return [proposal(keep, "merge", after, { target: { merge_ids: losers.map((l) => l.externalId), keeps: describe(keep), names: losers.map(describe) }, confidence: 0.97,
      rationale: "Same email address and same surname. Refinery keeps the record with more open deals, then the older one, and fills its gaps from the other.",
      evidence: [...f.evidence, ...losers.map((l) => ({ label: "Merged in", value: `record ${l.externalId}`, ref: ref(l) })), ...lost.map((value) => ({ label: "Lost", value }))] })];
  },
} satisfies Fixer;
