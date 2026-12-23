import { ObjectType, Props } from "./primitives";
import { CrmRecord, FieldSpec, RecordRef } from "./records";
import { Op, Reversibility } from "./proposals";

export interface Page { records: Omit<CrmRecord, "id">[]; links: { from: RecordRef; to: RecordRef; kind: string }[]; deleted: RecordRef[]; cursor: unknown; done: boolean }
export type WriteResult = { status: "succeeded"; response: unknown } | { status: "failed"; retryable: boolean; message: string } | { status: "unknown"; message: string };
export interface Capabilities { reversibility: Record<Op, Reversibility>; conditionalWrite: boolean; batchSize: number }
export interface Connector {
  provider: string; capabilities: Capabilities;
  fields(objectType: ObjectType): Promise<FieldSpec[]>;
  pull(objectType: ObjectType, cursor: unknown, signal: AbortSignal): Promise<Page>;
  read(refs: RecordRef[]): Promise<(Omit<CrmRecord, "id"> | null)[]>; // same order as refs; null when gone
  /** External ids of the records of toType that this record points to. */
  linked(from: RecordRef, toType: ObjectType): Promise<string[]>;
  write(change: { op: Op; ref: RecordRef; target: Record<string, unknown>; before: Props; after: Props; idempotencyKey: string }): Promise<WriteResult>;
}
