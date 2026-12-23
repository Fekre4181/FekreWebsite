import { z } from "zod";
import { ObjectType, Props, Uuid } from "./primitives";

export const RecordRef = z.object({ connectionId: Uuid, objectType: ObjectType, externalId: z.string() });
export type RecordRef = z.infer<typeof RecordRef>;
/** props use Refinery's canonical field names; the connector maps them to and from the CRM's. */
export const CrmRecord = RecordRef.extend({ id: Uuid, props: Props, sourceUpdatedAt: z.iso.datetime().nullable() });
export type CrmRecord = z.infer<typeof CrmRecord>;
export const FieldSpec = z.object({
  name: z.string(), label: z.string(),
  type: z.enum(["text", "email", "phone", "url", "number", "money", "date", "boolean", "picklist", "multi", "ref"]),
  options: z.array(z.string()).default([]), required: z.boolean().default(false), writable: z.boolean().default(true),
  critical: z.boolean().default(false), // owner, stage, amount, close date, lifecycle, email, consent
});
export type FieldSpec = z.infer<typeof FieldSpec>;
