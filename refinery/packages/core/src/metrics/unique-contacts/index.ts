import type { Metric } from "@refinery/contracts";
import { empty } from "../../shared";
export default {
  id: "unique-contacts", helpedBy: ["duplicate-exact-email"], objects: ["contact"], title: "Contacts without a duplicate", unit: "percent", better: "up",
  definition: "Contacts with an email address that no other contact shares, out of contacts with an email address.",
  add: (r, ctx) => (empty(r.props.email) ? { numerator: 0, denominator: 0 } : { numerator: ctx.linked(r, "same:email").some((o) => o.externalId !== r.externalId) ? 0 : 1, denominator: 1 }),
} satisfies Metric;
