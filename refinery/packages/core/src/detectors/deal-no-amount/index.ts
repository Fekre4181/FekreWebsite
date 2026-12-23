import type { Detector } from "@refinery/contracts";
import { empty, finding, isOpenDeal, text } from "../../shared";
export default {
  id: "deal-no-amount", version: 1, objects: ["deal"], title: "Open deal with no amount",
  why: "It counts as zero in the forecast.",
  detect: (r) => (isOpenDeal(r) && empty(r.props.amount) ? finding(r, "high", [{ label: "Stage", value: text(r.props.stage) }, { label: "Owner", value: text(r.props.owner) }]) : []),
} satisfies Detector;
