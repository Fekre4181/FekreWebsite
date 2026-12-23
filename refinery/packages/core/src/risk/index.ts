import { type CrmRecord, type DetectContext, type DraftProposal, type Op, type Reversibility, Risk } from "@refinery/contracts";
import { empty, fieldLabel, isOpenDeal } from "../shared";

// BUILD.md 8.3. Arithmetic, so that every score can be explained.
const BASE: Record<Op, [number, string]> = {
  update_fields: [5, ""], associate: [10, ""], reassign_owner: [25, "Moves the record to another owner"], merge: [60, "Combines records"], delete: [75, "Deletes a record"],
};
export function scoreRisk(p: DraftProposal, record: CrmRecord, ctx: DetectContext, reversibility: Reversibility): Risk {
  const [base, why] = BASE[p.op];
  let score = base; const reasons = why ? [why] : [];
  const add = (points: number, reason: string) => { score += points; reasons.push(reason); };
  const touched = Object.keys(p.after);
  const critical = touched.filter((k) => ctx.fields.get(k)?.critical);
  if (critical.length) add(20, `Changes ${critical.map((k) => fieldLabel(ctx, k).toLowerCase()).join(" and ")}, which other systems rely on`);
  if (touched.some((k) => !empty(p.before[k]))) add(10, "Replaces a value that is already there");
  if (isOpenDeal(record) || ctx.linked(record, "deal").some(isOpenDeal)) add(10, "The record has an open deal");
  score += Math.round((1 - p.confidence) * 40);
  if (p.confidence < 0.9) reasons.push("The evidence leaves some doubt");
  if (reversibility !== "full") add(15, reversibility === "none" ? "Can't be undone" : "Can only be partly undone");
  return Risk.parse({ score: Math.min(100, score), reasons, reversibility });
}
export const riskWord = (score: number) => (score < 20 ? "Low" : score < 45 ? "Moderate" : score < 70 ? "High" : "Severe");
