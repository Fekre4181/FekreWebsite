import type { Fixer, Props } from "@refinery/contracts";
import { empty, fieldLabel, proposal } from "../../shared";
export default {
  detector: "value-nonstandard",
  fix(f, ctx) {
    const r = f.records[0]!, after: Props = {};
    for (const field of ctx.fields.values()) {
      const value = r.props[field.name];
      if (empty(value)) continue;
      const n = ctx.normalise(field.name, value, r);
      if (n.ok && n.changed) after[field.name] = n.value;
    }
    const names = Object.keys(after).map((k) => fieldLabel(ctx, k).toLowerCase());
    if (!names.length) return [];
    return [proposal(r, "update_fields", after, { confidence: 0.99, evidence: f.evidence,
      rationale: `Same ${names.join(" and ")}, written in the standard format. Nothing else about the record changes.` })];
  },
} satisfies Fixer;
