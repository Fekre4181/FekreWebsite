import type { ArchitectureCheck, Blueprint, Cause, Diagnosis, Symptom } from "@refinery/contracts";
import { registry } from "./registry.gen";

const covers = (c: Pick<Cause, "explains" | "where">, s: Symptom) => c.explains.includes(s.detector) && c.where.some((w) => w.object === s.object && (s.field === null || w.field === s.field));
const rank = { critical: 3, high: 2, medium: 1, low: 0 } as Record<string, number>;

/** Causes first, biggest first. mayExplain is an upper bound, never a claim: a problem in the right place is not proof
 *  of its cause. A problem that two causes could explain counts for both, and once in the total. */
export function diagnose(b: Blueprint, symptoms: readonly Symptom[], checks: readonly ArchitectureCheck[] = registry): Diagnosis {
  const causes: Cause[] = [], notChecked: Diagnosis["notChecked"] = [];
  for (const c of checks) {
    const missing = c.needs.filter((p) => !b.parts.includes(p));
    if (missing.length) { notChecked.push({ check: c.id, missing }); continue; }
    for (const d of c.check(b)) causes.push({ ...d, check: c.id, mayExplain: symptoms.filter((s) => covers(d, s)).reduce((n, s) => n + s.count, 0) });
  }
  causes.sort((x, y) => y.mayExplain * y.confidence - x.mayExplain * x.confidence || (rank[y.severity] ?? 0) - (rank[x.severity] ?? 0) || (x.key < y.key ? -1 : 1));
  return { causes, notChecked, symptoms: symptoms.reduce((n, s) => n + s.count, 0), mayExplain: symptoms.filter((s) => causes.some((c) => covers(c, s))).reduce((n, s) => n + s.count, 0) };
}
export { registry as architectureChecks } from "./registry.gen";
