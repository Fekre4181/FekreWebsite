import type { CrmRecord, FieldSpec, Normalised, Value } from "@refinery/contracts";
import { registry } from "./normalisers/registry.gen";

const byId = new Map(registry.map((n) => [n.id, n]));
const NAMES = new Set(["first_name", "last_name"]);
/** Which rule applies to a field. Fields with none are left alone. */
export function normaliserFor(field: FieldSpec) {
  if (!field.writable) return undefined;
  if (field.type === "text") return NAMES.has(field.name) ? byId.get("person-name") : undefined;
  if (field.type === "picklist") return field.name === "country" ? byId.get("country") : undefined;
  return byId.get(field.type === "url" ? "domain" : field.type);
}
export function normalise(field: FieldSpec, value: Value, record: CrmRecord): Normalised {
  const rule = normaliserFor(field);
  return rule ? rule.normalise(value, record) : { ok: false, reason: "there is no rule for this field" };
}
