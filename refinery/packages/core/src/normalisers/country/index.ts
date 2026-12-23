import type { Normaliser, Value } from "@refinery/contracts";

const names = new Intl.DisplayNames(["en"], { type: "region" });
const known = new Map<string, string>();
for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
  const code = String.fromCharCode(a, b), name = names.of(code);
  // Intl also knows retired codes ("BU", "UK"). Keep a code only if it is its own canonical form.
  if (name && name !== code && new Intl.Locale("und", { region: code }).maximize().region === code && Intl.getCanonicalLocales(`und-${code}`)[0] === `und-${code}` && !known.has(name.toLowerCase())) {
    known.set(name.toLowerCase(), code);
    known.set(code.toLowerCase(), code);
  }
}
for (const [word, code] of Object.entries({ usa: "US", "u.s.": "US", "u.s.a.": "US", america: "US", "united states of america": "US", uk: "GB", "u.k.": "GB",
  "great britain": "GB", england: "GB", scotland: "GB", wales: "GB", deutschland: "DE", holland: "NL", "the netherlands": "NL", españa: "ES" })) known.set(word, code);

export const countryCode = (v: Value | undefined): string | null => (typeof v === "string" ? known.get(v.trim().toLowerCase()) ?? null : null);

/** Handles only a picklist field named "country"; other picklists need the workspace's own mapping. */
export default {
  id: "country", version: 1, fieldTypes: ["picklist"],
  normalise(value) {
    const code = countryCode(value);
    return code ? { ok: true, value: code, changed: code !== value } : { ok: false, reason: "not a country name we recognise" };
  },
} satisfies Normaliser;
