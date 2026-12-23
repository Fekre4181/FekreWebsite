import type { Fixer } from "@refinery/contracts";
import { nameOf, proposal, ref, text } from "../../shared";
export default {
  detector: "orphan-contact",
  fix(f, ctx) {
    const r = f.records[0]!, matches = ctx.linked(r, "same:domain").filter((o) => o.objectType === "company");
    if (matches.length !== 1) return []; // none, or more than one: someone has to choose
    const company = matches[0]!;
    return [proposal(r, "associate", { company: company.externalId }, { before: { company: null }, target: { type: "company", id: company.externalId, name: nameOf(company) }, confidence: 0.96,
      rationale: `The email address is at ${text(company.props.domain)}, which belongs to ${nameOf(company)} and no other company in the CRM.`,
      evidence: [...f.evidence, { label: "Company domain", value: text(company.props.domain), ref: ref(company) }] })];
  },
} satisfies Fixer;
