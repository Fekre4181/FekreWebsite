import type { Metric } from "@refinery/contracts";
export default {
  id: "contact-linked", helpedBy: ["orphan-contact"], objects: ["contact"], title: "Contacts linked to a company", unit: "percent", better: "up",
  definition: "Contacts attached to at least one company, out of all contacts.",
  add: (r, ctx) => ({ numerator: ctx.linked(r, "company").length ? 1 : 0, denominator: 1 }),
} satisfies Metric;
