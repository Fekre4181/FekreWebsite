import type { Metric } from "@refinery/contracts";
import { empty, isOpenDeal, text, today } from "../../shared";
export default {
  id: "deal-ready", helpedBy: ["deal-no-amount", "deal-close-past", "deal-no-next-step", "deal-no-contact"], objects: ["deal"], title: "Open deals ready to forecast", unit: "percent", better: "up",
  definition: "Open deals with an amount, a close date that has not passed, a next step and at least one contact, out of all open deals.",
  add: (r, ctx) => (!isOpenDeal(r) ? { numerator: 0, denominator: 0 } : {
    numerator: !empty(r.props.amount) && text(r.props.close_date) >= today(ctx.now) && !empty(r.props.next_step) && ctx.linked(r, "contact").length ? 1 : 0, denominator: 1 }),
} satisfies Metric;
