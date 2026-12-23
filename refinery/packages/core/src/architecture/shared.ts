import type { Blueprint, FieldRef, Writer } from "@refinery/contracts";
export const same = (a: FieldRef, b: FieldRef) => a.object === b.object && a.field === b.field;
export const id = (f: FieldRef) => `${f.object}.${f.field}`;
export const labelOf = (b: Blueprint, f: FieldRef) => b.fields.find((x) => same(x, f))?.label ?? f.field;
export const active = (b: Blueprint) => b.writers.filter((w) => w.active);
/** Fields that something may overwrite, each with everything that does. */
export function overwritten(b: Blueprint) {
  const by = new Map<string, { field: FieldRef; writers: Writer[] }>();
  for (const w of active(b)) for (const f of w.writes) {
    if (f.mode !== "overwrite") continue;
    const at = by.get(id(f)) ?? { field: { object: f.object, field: f.field }, writers: [] };
    if (!at.writers.includes(w)) at.writers.push(w);
    by.set(id(f), at);
  }
  return [...by.values()];
}
