import type { Normaliser } from "@refinery/contracts";
import { type CountryCode, parsePhoneNumberFromString } from "libphonenumber-js";
import { countryCode } from "../country/index";

export default {
  id: "phone", version: 1, fieldTypes: ["phone"],
  normalise(value, record) {
    if (typeof value !== "string") return { ok: false, reason: "not text" };
    const country = countryCode(record.props.country);
    // Without a country code or a known country, any guess could be a stranger's real number.
    if (!country && !value.trim().startsWith("+")) return { ok: false, reason: "the country is unknown" };
    const parsed = parsePhoneNumberFromString(value, (country ?? undefined) as CountryCode | undefined);
    if (!parsed?.isPossible()) return { ok: false, reason: "not a complete phone number" };
    const out = parsed.number + (parsed.ext ? ` x${parsed.ext}` : "");
    return { ok: true, value: out, changed: out !== value };
  },
} satisfies Normaliser;
