import { z } from "zod";
import { Props, Value } from "./primitives";
import { CrmRecord, RecordRef } from "./records";
import { type DetectContext, type DraftFinding, Evidence } from "./detect";
import type { Normalised } from "./matching";

export const Op = z.enum(["update_fields", "merge", "delete", "associate", "reassign_owner"]);
export type Op = z.infer<typeof Op>;
export const Reversibility = z.enum(["full", "partial", "none"]);
export type Reversibility = z.infer<typeof Reversibility>;
export const DraftProposal = RecordRef.extend({
  op: Op, target: z.record(z.string(), z.unknown()).default({}), before: Props, after: Props,
  confidence: z.number().min(0).max(1), rationale: z.string().min(1).max(600), evidence: z.array(Evidence).min(1),
});
export type DraftProposal = z.infer<typeof DraftProposal>;
export const Risk = z.object({ score: z.number().int().min(0).max(100), reasons: z.array(z.string()), reversibility: Reversibility });
export type Risk = z.infer<typeof Risk>;
export interface FixContext extends DetectContext { normalise(field: string, value: Value, record: CrmRecord): Normalised }
/** Turns a finding into proposals without a model. Returns [] when judgement is needed. */
export interface Fixer { detector: string; fix(finding: DraftFinding, ctx: FixContext): DraftProposal[] }
