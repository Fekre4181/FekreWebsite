import { z } from "zod";
import { ObjectType, Uuid, Value } from "./primitives";
import { CrmRecord } from "./records";
import { type DetectContext, Evidence } from "./detect";

export const Scope = z.object({
  objectType: ObjectType, connectionId: Uuid.optional(),
  where: z.array(z.object({ field: z.string(), op: z.enum(["eq", "neq", "in", "is_empty", "not_empty", "before", "after", "gt", "lt"]), value: Value.optional() })).default([]),
});
export type Scope = z.infer<typeof Scope>;
export const Plan = z.object({
  summary: z.string().max(400), detectors: z.array(z.string()).min(1), scopes: z.array(Scope).min(1), shardSize: z.number().int().min(50).max(2000),
  agents: z.array(z.enum(["matcher", "normaliser", "researcher", "sceptic"])).max(4), expectedRecords: z.number().int().nonnegative(),
  stopWhen: z.string().max(200),
});
export type Plan = z.infer<typeof Plan>;
export interface Metric { id: string; /** detectors whose fixes move this number */ helpedBy: string[]; objects: ObjectType[]; title: string; unit: "percent" | "count" | "usd" | "days"; better: "up" | "down"; definition: string;
  add(record: CrmRecord, ctx: DetectContext): { numerator: number; denominator: number; segment?: string } }
export interface MonitorKind<C = unknown> { kind: string; title: string; config: z.ZodType<C>;
  evaluate(input: { now: Date; config: C; points: { at: Date; numerator: number; denominator: number }[] }): { firing: boolean; title: string; evidence: Evidence[] } }
