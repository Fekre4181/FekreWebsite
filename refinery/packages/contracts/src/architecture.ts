import { z } from "zod";
import { Severity } from "./primitives";
import { FieldSpec } from "./records";
import { Evidence } from "./detect";

/** How a CRM is built, as opposed to what is in it. Connectors fill it; nothing here holds a customer's record. */
export const FieldRef = z.object({ object: z.string(), field: z.string() });
export type FieldRef = z.infer<typeof FieldRef>;
/** The parts a connector managed to read. A part that is missing was not checked, which is not the same as fine. */
export const BlueprintPart = z.enum(["fields", "writers", "history", "overlaps", "links", "pipelines", "people"]);
export type BlueprintPart = z.infer<typeof BlueprintPart>;
const share = z.number().min(0).max(1), count = z.number().int().min(0);
export const Writer = z.object({
  id: z.string(), name: z.string(), app: z.string(), // app: the system it runs in, such as "crm" or "marketing"
  kind: z.enum(["automation", "integration", "form", "import"]), active: z.boolean(), owner: z.string().nullable(),
  reads: z.array(FieldRef), // a change to one of these starts it
  writes: z.array(FieldRef.extend({ mode: z.enum(["overwrite", "fill_empty"]), value: z.string().nullable() })), // null: not a fixed value
  errors30d: count,
});
export type Writer = z.infer<typeof Writer>;
export const Blueprint = z.object({
  readAt: z.iso.datetime(), parts: z.array(BlueprintPart),
  objects: z.array(z.object({ name: z.string(), label: z.string(), records: count, custom: z.boolean() })),
  fields: z.array(FieldRef.extend({ label: z.string(), type: FieldSpec.shape.type, options: z.array(z.string()), required: z.boolean(), custom: z.boolean(), filled: share, usedBy: z.array(z.string()) })),
  writers: z.array(Writer),
  /** Which system is meant to own a field, where a person has said so. */
  masters: z.array(FieldRef.extend({ app: z.string() })),
  /** Fields whose value was changed and then changed back within 30 days. */
  flips: z.array(FieldRef.extend({ records: count, writers: z.array(z.string()) })),
  /** Two fields of one object: records with both filled, and how often they agree. */
  overlaps: z.array(z.object({ object: z.string(), a: z.string(), b: z.string(), both: count, agree: share })),
  links: z.array(z.object({ from: z.string(), to: z.string(), covered: share, many: z.boolean() })),
  pipelines: z.array(z.object({ object: z.string(), name: z.string(), stages: z.array(z.object({ name: z.string(), records: count, medianDays: z.number().min(0).nullable(), required: z.array(z.string()) })) })),
  people: z.array(z.object({ name: z.string(), active: z.boolean(), admin: z.boolean(), owns: count })),
});
export type Blueprint = z.infer<typeof Blueprint>;

/** Steps a person carries out. Refinery never changes a workflow, field or integration by itself. */
export const Remedy = z.object({
  summary: z.string(), steps: z.array(z.object({ do: z.string(), where: z.enum(["crm", "integration", "process"]), reversible: z.boolean() })).min(1),
  ask: z.string().nullable(), // the question only the business can answer, if there is one
});
export type Remedy = z.infer<typeof Remedy>;
export interface DraftCause {
  key: string; severity: z.infer<typeof Severity>; confidence: number; headline: string; // key: stable across reads
  where: FieldRef[]; evidence: Evidence[]; remedy: Remedy;
  explains: string[]; // detector ids whose problems this can cause
}
/** Pure and deterministic, like a detector, but over the whole blueprint. */
export interface ArchitectureCheck {
  id: string; version: number; title: string; why: string; needs: BlueprintPart[];
  check(b: Blueprint): DraftCause[];
}
/** Open problems, counted. field is null when the problem is about the whole record. */
export interface Symptom { detector: string; object: string; field: string | null; count: number }
export interface Cause extends DraftCause { check: string; mayExplain: number }
export interface Diagnosis { causes: Cause[]; notChecked: { check: string; missing: BlueprintPart[] }[]; symptoms: number; mayExplain: number }
