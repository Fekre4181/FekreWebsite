import { z } from "zod";

export const JobKind = z.enum(["crm.sync", "crm.webhook", "chat.turn", "run.plan", "run.scan", "run.judge", "run.propose", "run.measure", "run.finish",
  "change.apply", "change.verify", "change.rollback", "monitor.evaluate", "goal.schedule", "proposal.expire", "notify.send", "retention.sweep"]);
export type JobKind = z.infer<typeof JobKind>;
export interface JobContext { orgId: string; runId: string | null; attempt: number; signal: AbortSignal }
/** Sent on the private channel org:<id>. Ids only: the client refetches, so RLS still decides what it sees. */
export const LiveEvent = z.object({ topic: z.enum(["run", "proposal", "change", "incident", "goal", "metric", "sync"]), id: z.string(), at: z.iso.datetime() });
export type LiveEvent = z.infer<typeof LiveEvent>;
