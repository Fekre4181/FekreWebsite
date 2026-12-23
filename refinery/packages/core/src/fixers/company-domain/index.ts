import type { Fixer } from "@refinery/contracts";
import { getDomain } from "tldts";
import { TYPOS } from "../../detectors/email-typo-domain/index";
import { empty, proposal, text } from "../../shared";
const PERSONAL = new Set(["gmail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com", "aol.com", "proton.me", ...Object.keys(TYPOS)]);
export default {
  detector: "company-no-domain",
  fix(f, ctx) {
    const r = f.records[0]!;
    const domains = ctx.linked(r, "contact").filter((c) => !empty(c.props.email)).map((c) => getDomain(text(c.props.email).trim().toLowerCase().split("@")[1] ?? "") ?? "").filter((d) => d && !PERSONAL.has(d));
    if (domains.length < 2 || new Set(domains).size !== 1) return []; // two people must agree, and nobody may disagree
    return [proposal(r, "update_fields", { domain: domains[0]! }, { confidence: 0.94, rationale: `All ${domains.length} contacts with a work email here use ${domains[0]}.`,
      evidence: [{ label: "Contacts at this domain", value: String(domains.length) }] })];
  },
} satisfies Fixer;
