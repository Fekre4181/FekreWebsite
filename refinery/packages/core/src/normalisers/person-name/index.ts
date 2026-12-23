import type { Normaliser } from "@refinery/contracts";

/** Fixes only names typed all in capitals or all in lower case. Mixed case (McKay, de la Cruz) is someone's choice. */
export default {
  id: "person-name", version: 1, fieldTypes: ["text"],
  normalise(value) {
    if (typeof value !== "string" || !value.trim()) return { ok: false, reason: "empty" };
    const trimmed = value.trim().replace(/\s+/g, " ");
    const oneCase = trimmed.length > 2 && (trimmed === trimmed.toUpperCase() || trimmed === trimmed.toLowerCase()) && /\p{L}/u.test(trimmed);
    // "McKAY" or "O'BRIEN" could be cased in more than one way.
    if (oneCase && /^(mc|mac|o')/i.test(trimmed)) return { ok: false, reason: "the right capitals are unclear" };
    const out = oneCase ? trimmed.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, letter: string) => sep + letter.toUpperCase()) : trimmed;
    return { ok: true, value: out, changed: out !== value };
  },
} satisfies Normaliser;
