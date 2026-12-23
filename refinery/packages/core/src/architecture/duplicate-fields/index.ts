import type { ArchitectureCheck } from "@refinery/contracts";
import { labelOf } from "../shared";
const ENOUGH = 20, AGREE = 0.9;
export default {
  id: "duplicate-fields", version: 1, title: "Two fields for the same thing", needs: ["fields", "overlaps"],
  why: "People and tools fill whichever they find, so every report misses part of the answer.",
  check: (b) => b.overlaps.flatMap((o) => {
    // Agreement on a handful of records, or between two yes/no fields, is chance.
    const [x, y] = [o.a, o.b].map((name) => b.fields.find((f) => f.object === o.object && f.field === name));
    if (!x || !y || o.both < ENOUGH || o.agree < AGREE || x.type === "boolean" || y.type === "boolean") return [];
    // Keep the standard field if only one is; otherwise the one in more use, then the fuller one.
    const [keep, retire] = [x, y].toSorted((p, q) => Number(p.custom) - Number(q.custom) || q.usedBy.length - p.usedBy.length || q.filled - p.filled || (p.field < q.field ? -1 : 1)) as [typeof x, typeof y];
    const pct = (n: number) => `${Math.round(n * 100)}%`, label = (f: typeof x) => (keep.label === retire.label ? `${f.label} (${f.field})` : labelOf(b, f));
    return [{
      key: `duplicate-fields:${o.object}.${[o.a, o.b].sort().join("+")}`, severity: "medium" as const, confidence: Math.min(0.95, o.agree),
      headline: `${label(keep)} and ${label(retire)} on ${o.object} hold the same thing`,
      where: [keep, retire].map(({ object, field }) => ({ object, field })),
      evidence: [{ label: "Same value", value: `${pct(o.agree)} of ${o.both} records with both` }, ...[keep, retire].map((f) => ({ label: label(f), value: `${pct(f.filled)} filled, used in ${f.usedBy.length} places` }))],
      explains: ["value-nonstandard", "required-missing", "deal-no-next-step", "deal-no-amount", "source-missing", "company-no-domain"],
      remedy: {
        summary: `Keep ${label(keep)} and retire ${label(retire)}.`,
        steps: [
          { do: `Copy ${label(retire)} into ${label(keep)} where ${label(keep)} is empty, as proposals to review`, where: "crm" as const, reversible: true },
          ...retire.usedBy.map((u) => ({ do: `Point "${u}" at ${label(keep)}`, where: "crm" as const, reversible: true })),
          { do: `Hide ${label(retire)} from forms and views for 30 days before anyone deletes it`, where: "crm" as const, reversible: true },
        ],
        ask: o.agree < 1 ? `Is there a reason the two differ on ${Math.max(1, Math.round((1 - o.agree) * o.both))} records?` : null,
      },
    }];
  }),
} satisfies ArchitectureCheck;
