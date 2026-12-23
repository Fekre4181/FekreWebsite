import type { Normaliser } from "@refinery/contracts";
export default {
  id: "email", version: 1, fieldTypes: ["email"],
  normalise(value) {
    const out = typeof value === "string" ? value.trim().toLowerCase() : "";
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out) ? { ok: true, value: out, changed: out !== value } : { ok: false, reason: "not an email address" };
  },
} satisfies Normaliser;
