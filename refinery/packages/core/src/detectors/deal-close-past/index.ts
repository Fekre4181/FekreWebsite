import type { Detector } from "@refinery/contracts";
import { empty, finding, isOpenDeal, text, today } from "../../shared";
export default {
  id: "deal-close-past", version: 1, objects: ["deal"], title: "Open deal whose close date has passed",
  why: "The forecast for this quarter includes money that did not arrive.",
  detect: (r, ctx) => (isOpenDeal(r) && !empty(r.props.close_date) && text(r.props.close_date) < today(ctx.now) ? finding(r, "high", [{ label: "Close date", value: text(r.props.close_date) }, { label: "Owner", value: text(r.props.owner) }]) : []),
} satisfies Detector;
