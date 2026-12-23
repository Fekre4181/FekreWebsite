import type { Detector } from "@refinery/contracts";
import { finding, text } from "../../shared";
export default {
  id: "orphan-contact", version: 1, objects: ["contact"], title: "Contact with no company",
  why: "Nobody sees this person when they look at the account, so work is repeated or missed.",
  detect: (r, ctx) => (ctx.linked(r, "company").length ? [] : finding(r, "medium", [{ label: "Email", value: text(r.props.email) || "none" }])),
} satisfies Detector;
