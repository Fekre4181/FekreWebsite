import { z } from "zod";

export const Uuid = z.uuid();
export const Role = z.enum(["owner", "admin", "approver", "operator", "viewer"]);
export const Severity = z.enum(["info", "low", "medium", "high", "critical"]);
export const ObjectType = z.string().regex(/^[a-z][a-z0-9_]*$/); // contact, company, deal, lead, or a custom object
export type ObjectType = z.infer<typeof ObjectType>;
/** One CRM value. Dates are ISO strings, money is a decimal string, an empty field is null. */
export const Value = z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string())]);
export type Value = z.infer<typeof Value>;
export const Props = z.record(z.string(), Value);
export type Props = z.infer<typeof Props>;
