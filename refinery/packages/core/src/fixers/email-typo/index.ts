import type { Fixer } from "@refinery/contracts";
import { corrected } from "../../detectors/email-typo-domain/index";
import { proposal, text } from "../../shared";
export default {
  detector: "email-typo-domain",
  fix(f) {
    const r = f.records[0]!, fixed = corrected(text(r.props.email));
    if (!fixed) return [];
    const [was, is] = [text(r.props.email).split("@")[1], fixed.split("@")[1]];
    return [proposal(r, "update_fields", { email: fixed }, { confidence: 0.93, evidence: f.evidence, rationale: `${was} is not a mail provider; ${is} is one letter away. The part before the @ stays as it was.` })];
  },
} satisfies Fixer;
