import type { Detector } from "@refinery/contracts";
import { empty, finding } from "../../shared";
export default {
  id: "company-no-domain", version: 1, objects: ["company"], title: "Company with no domain",
  why: "Without a domain, new leads can't be matched to the account and duplicates appear.",
  detect: (r, ctx) => (empty(r.props.domain) ? finding(r, "medium", [{ label: "Contacts", value: String(ctx.linked(r, "contact").length) }]) : []),
} satisfies Detector;
