import type { CrmRecord, DetectContext, Detector } from "@refinery/contracts";
import { finding, text } from "../../shared";
/** Keep the record with the most open deals, then the oldest, then the lowest id so that the answer never changes. */
export function keepFirst(records: readonly CrmRecord[], ctx: DetectContext): CrmRecord[] {
  const deals = (r: CrmRecord) => ctx.linked(r, "deal").length;
  return [...records].sort((a, b) => deals(b) - deals(a) || text(a.props.created_on).localeCompare(text(b.props.created_on)) || a.externalId.localeCompare(b.externalId));
}
export default {
  id: "duplicate-exact-email", version: 1, objects: ["contact"], title: "Two contacts with the same email address",
  why: "The same person gets every message twice, and their history is split.",
  detect(r, ctx) {
    const same = ctx.linked(r, "same:email").filter((o) => o.externalId !== r.externalId);
    if (!same.length) return [];
    const [keep, ...rest] = keepFirst([r, ...same], ctx);
    if (keep!.externalId !== r.externalId) return []; // reported once, from the record we would keep
    return finding(r, "high", [{ label: "Email", value: text(r.props.email).trim().toLowerCase() }, { label: "Records", value: String(rest.length + 1) }], rest);
  },
} satisfies Detector;
