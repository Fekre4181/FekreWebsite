import type { Normaliser } from "@refinery/contracts";
import { getDomain } from "tldts";
export default {
  id: "domain", version: 1, fieldTypes: ["url"],
  normalise(value) {
    const out = typeof value === "string" ? getDomain(value.trim().toLowerCase()) : null;
    return out ? { ok: true, value: out, changed: out !== value } : { ok: false, reason: "not a web domain" };
  },
} satisfies Normaliser;
