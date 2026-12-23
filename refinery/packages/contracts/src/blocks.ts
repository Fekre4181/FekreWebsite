import { z } from "zod";
import { Uuid, Value } from "./primitives";
import { RecordRef } from "./records";
import { Evidence } from "./detect";
import { Plan, Scope } from "./goals";

const id = Uuid;
export const ChartSpec = z.object({
  title: z.string(), subtitle: z.string().optional(), form: z.enum(["line", "bar", "stacked", "heatmap", "flow", "dot"]),
  unit: z.enum(["percent", "count", "usd", "days"]), x: z.array(z.string()).max(400),
  series: z.array(z.object({ name: z.string(), values: z.array(z.number().nullable()) })).min(1).max(8),
  annotations: z.array(z.object({ x: z.string(), label: z.string(), runId: Uuid.optional() })).max(6).default([]),
  source: z.string(),                                   // which query produced it, and when
});
export type ChartSpec = z.infer<typeof ChartSpec>;
export const Block = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), markdown: z.string() }),
  z.object({ type: z.literal("metric"), metric: z.string(), value: z.number(), unit: ChartSpec.shape.unit, delta: z.number().nullable(), better: z.enum(["up", "down"]), asOf: z.iso.datetime() }),
  z.object({ type: z.literal("chart"), chart: ChartSpec }),
  z.object({ type: z.literal("table"), columns: z.array(z.object({ key: z.string(), label: z.string(), numeric: z.boolean().default(false) })).max(8), rows: z.array(z.record(z.string(), Value)).max(50), total: z.number().int() }),
  z.object({ type: z.literal("records"), refs: z.array(RecordRef).max(20) }),
  z.object({ type: z.literal("proposal"), proposalId: id }),
  z.object({ type: z.literal("batch"), proposalIds: z.array(id).min(2).max(200), title: z.string() }),
  z.object({ type: z.literal("goal_draft"), title: z.string(), metric: z.string(), comparator: z.enum(["gte", "lte"]), target: z.number(), scope: Scope, budgetUsd: z.number() }),
  z.object({ type: z.literal("plan"), runId: id, plan: Plan }),
  z.object({ type: z.literal("run"), runId: id }),
  z.object({ type: z.literal("incident"), incidentId: id }),
  z.object({ type: z.literal("receipt"), changeIds: z.array(id).min(1) }),
  z.object({ type: z.literal("sources"), items: z.array(Evidence).min(1) }),
  z.object({ type: z.literal("problem"), title: z.string(), next: z.string() }),
]);
export type Block = z.infer<typeof Block>;
