import { z } from "zod";
import { ObjectType, Value } from "./primitives";
import { CrmRecord, FieldSpec } from "./records";

export type Normalised = { ok: true; value: Value; changed: boolean } | { ok: false; reason: string };
export interface Normaliser { id: string; version: number; fieldTypes: FieldSpec["type"][]; normalise(value: Value, record: CrmRecord): Normalised }
export interface KeyMaker { kind: string; objects: ObjectType[]; keys(record: CrmRecord): string[] }
export interface PairFeature { id: string; objects: ObjectType[]; /** -1 contradicts, 0 says nothing, 1 agrees */ score(a: CrmRecord, b: CrmRecord): number }
export const MatchVerdict = z.object({ verdict: z.enum(["same", "different", "unsure"]), confidence: z.number().min(0).max(1), because: z.string().max(400) });
export type MatchVerdict = z.infer<typeof MatchVerdict>;
