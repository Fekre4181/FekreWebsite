import type { Detector } from "@refinery/contracts";
import { finding, isOpenDeal, text } from "../../shared";
export default {
  id: "deal-no-contact", version: 1, objects: ["deal"], title: "Open deal with nobody attached",
  why: "If the owner leaves, nobody knows who the buyer is.",
  detect: (r, ctx) => (isOpenDeal(r) && !ctx.linked(r, "contact").length ? finding(r, "medium", [{ label: "Owner", value: text(r.props.owner) }]) : []),
} satisfies Detector;
