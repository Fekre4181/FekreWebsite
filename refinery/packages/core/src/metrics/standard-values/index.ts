import type { Metric } from "@refinery/contracts";
import { normalise } from "../../normalise";
import { empty } from "../../shared";
export default {
  id: "standard-values", helpedBy: ["value-nonstandard"], objects: ["contact", "company"], title: "Values in standard format", unit: "percent", better: "up",
  definition: "Of the filled phone, country, name, email and domain fields that follow a rule, the share already in the standard form.",
  add(r, ctx) {
    let numerator = 0, denominator = 0;
    for (const field of ctx.fields.values()) {
      const v = r.props[field.name];
      if (empty(v)) continue;
      const n = normalise(field, v, r);
      if (n.ok) { denominator++; if (!n.changed) numerator++; }
    }
    return { numerator, denominator };
  },
} satisfies Metric;
