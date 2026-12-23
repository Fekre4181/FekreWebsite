import type { Metric } from "@refinery/contracts";
import { empty } from "../../shared";
export default {
  id: "company-domain", helpedBy: ["company-no-domain"], objects: ["company"], title: "Companies with a domain", unit: "percent", better: "up",
  definition: "Companies whose domain field is filled, out of all companies.",
  add: (r) => ({ numerator: empty(r.props.domain) ? 0 : 1, denominator: 1 }),
} satisfies Metric;
