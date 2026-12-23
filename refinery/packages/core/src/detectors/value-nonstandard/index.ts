import type { Detector, Evidence } from "@refinery/contracts";
import { normalise } from "../../normalise";
import { empty, finding, text } from "../../shared";
export default {
  id: "value-nonstandard", version: 1, objects: ["contact", "company"], title: "Values in a non-standard format",
  why: "The same country or phone number written five ways breaks routing, dialling and every report that groups by it.",
  detect(record, ctx) {
    const evidence: Evidence[] = [];
    for (const field of ctx.fields.values()) {
      const value = record.props[field.name];
      if (empty(value)) continue;
      const n = normalise(field, value, record);
      if (n.ok && n.changed) evidence.push({ label: field.label, value: text(value) });
    }
    return evidence.length ? finding(record, "low", evidence) : [];
  },
} satisfies Detector;
