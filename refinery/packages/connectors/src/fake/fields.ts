import { FieldSpec, type ObjectType } from "@refinery/contracts";
const f = (name: string, label: string, type: FieldSpec["type"], more: Partial<FieldSpec> = {}) => FieldSpec.parse({ name, label, type, ...more });
export const COUNTRIES = ["US", "GB", "DE", "FR", "CA", "AU", "NL", "ES"];
export const STAGES = ["qualified", "demo", "proposal", "negotiation", "closed_won", "closed_lost"];
export const FIELDS: Record<ObjectType, FieldSpec[]> = {
  contact: [
    f("first_name", "First name", "text"), f("last_name", "Last name", "text"), f("email", "Email", "email", { critical: true }),
    f("phone", "Phone", "phone"), f("country", "Country", "picklist", { options: COUNTRIES }), f("title", "Job title", "text"),
    f("created_on", "Created", "date", { writable: false }),
  ],
  company: [
    f("name", "Name", "text", { required: true }), f("domain", "Domain", "url"), f("country", "Country", "picklist", { options: COUNTRIES }),
    f("phone", "Phone", "phone"), f("employees", "Employees", "number"), f("created_on", "Created", "date", { writable: false }),
  ],
  deal: [
    f("name", "Name", "text", { required: true }), f("amount", "Amount", "money", { critical: true }), f("stage", "Stage", "picklist", { critical: true, options: STAGES }),
    f("close_date", "Close date", "date", { critical: true }), f("next_step", "Next step", "text"), f("owner", "Owner", "text", { critical: true }),
    f("created_on", "Created", "date", { writable: false }),
  ],
};
