import { z } from "zod";
import { ObjectType, Severity } from "./primitives";
import { CrmRecord, FieldSpec, RecordRef } from "./records";

export const Evidence = z.object({ label: z.string(), value: z.string(), ref: RecordRef.optional(), url: z.url().optional() });
export type Evidence = z.infer<typeof Evidence>;
export interface DraftFinding { records: CrmRecord[]; severity: z.infer<typeof Severity>; evidence: Evidence[]; /** stable across runs */ key: string }
export interface DetectContext {
  now: Date;                                            // injected; never call Date.now()
  fields: ReadonlyMap<string, FieldSpec>;
  /** kind is the other record's type ("company"), or "same:<key>" for records of this type that share a key ("same:email") */
  linked(record: CrmRecord, kind: string): readonly CrmRecord[];
  config: Readonly<Record<string, unknown>>;
}
/** Pure and deterministic: same input, same output, no I/O. */
export interface Detector {
  id: string; version: number; objects: ObjectType[]; title: string;
  why: string;                                          // one sentence a sales leader understands
  detect(record: CrmRecord, ctx: DetectContext): DraftFinding[];
}
