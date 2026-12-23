import type { Detector } from "@refinery/contracts";
import { empty, finding, isOpenDeal, text } from "../../shared";
export default {
  id: "deal-no-next-step", version: 1, objects: ["deal"], title: "Open deal with no next step",
  why: "Deals with nothing planned tend to stall without anyone noticing.",
  detect: (r) => (isOpenDeal(r) && empty(r.props.next_step) ? finding(r, "medium", [{ label: "Stage", value: text(r.props.stage) }, { label: "Owner", value: text(r.props.owner) }]) : []),
} satisfies Detector;
