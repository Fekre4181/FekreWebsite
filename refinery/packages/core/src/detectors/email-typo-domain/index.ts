import type { Detector } from "@refinery/contracts";
import { finding, text } from "../../shared";
/** Only misspellings that no real mail provider uses. */
export const TYPOS: Record<string, string> = { "gmial.com": "gmail.com", "gamil.com": "gmail.com", "gmai.com": "gmail.com", "hotmial.com": "hotmail.com", "outlok.com": "outlook.com", "yaho.com": "yahoo.com" };
export const corrected = (email: string) => {
  const [local, domain] = email.trim().toLowerCase().split("@");
  return local && domain && Object.hasOwn(TYPOS, domain) ? `${local}@${TYPOS[domain]}` : null;
};
export default {
  id: "email-typo-domain", version: 1, objects: ["contact"], title: "Email address with a misspelled provider",
  why: "Every message to this person bounces, and bounces hurt delivery for everyone else.",
  detect: (r) => (corrected(text(r.props.email)) ? finding(r, "medium", [{ label: "Email", value: text(r.props.email) }]) : []),
} satisfies Detector;
