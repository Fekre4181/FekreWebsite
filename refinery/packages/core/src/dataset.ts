import type { CrmRecord, DetectContext, FieldSpec, FixContext } from "@refinery/contracts";
import { getDomain } from "tldts";
import { normalise } from "./normalise";
import { empty, text } from "./shared";

/** Blocking keys: records that could be the same or belong together share one. */
export function keysOf(r: Pick<CrmRecord, "objectType" | "props">): { kind: string; value: string }[] {
  const keys: { kind: string; value: string }[] = [];
  if (r.objectType === "contact" && !empty(r.props.email)) {
    const email = text(r.props.email).trim().toLowerCase(), domain = getDomain(email.split("@")[1] ?? "");
    keys.push({ kind: "email", value: email });
    if (domain) keys.push({ kind: "domain", value: domain });
  }
  if (r.objectType === "company" && !empty(r.props.domain)) {
    const domain = getDomain(text(r.props.domain).trim().toLowerCase());
    if (domain) keys.push({ kind: "domain", value: domain });
  }
  return keys;
}

export interface Neighbours { links: Map<string, CrmRecord[]>; keys: Map<string, CrmRecord[]> }
/** The records of one shard, and what they touch, as the pure rules see them. */
export function context(now: Date, fields: Map<string, FieldSpec>, near: Neighbours): FixContext {
  const ctx: DetectContext & FixContext = {
    now, fields, config: {},
    linked(r, kind) {
      if (!kind.startsWith("same:")) return (near.links.get(r.id) ?? []).filter((o) => o.objectType === kind);
      const wanted = kind.slice(5);
      return keysOf(r).filter((k) => k.kind === wanted).flatMap((k) => near.keys.get(`${wanted}:${k.value}`) ?? [])
        // An email key identifies a person, so it only compares contacts. A domain key crosses types on purpose.
        .filter((o) => wanted !== "email" || o.objectType === r.objectType);
    },
    normalise(field, value, record) {
      const spec = fields.get(field);
      return spec ? normalise(spec, value, record) : { ok: false, reason: "unknown field" };
    },
  };
  return ctx;
}
