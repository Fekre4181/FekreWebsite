import type { Metric } from "@refinery/contracts";
import { corrected } from "../../detectors/email-typo-domain/index";
import { empty, text } from "../../shared";
export default {
  id: "contact-reachable", helpedBy: ["email-typo-domain"], objects: ["contact"], title: "Contacts we can reach", unit: "percent", better: "up",
  definition: "Contacts with a phone number, or an email address without a known misspelling, out of all contacts.",
  add: (r) => ({ numerator: !empty(r.props.phone) || (!empty(r.props.email) && !corrected(text(r.props.email))) ? 1 : 0, denominator: 1 }),
} satisfies Metric;
