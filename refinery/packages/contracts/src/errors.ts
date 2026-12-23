export const ERRORS = {
  RF001: "Agents are stopped for this workspace. An admin can start them again in Settings.",
  RF002: "That budget is above the limit for one run.",
  RF003: "This workspace is set to observe only, so agents can't propose changes.",
  RF004: "This proposal has changed or can't be edited that way. Reload to see the current version.",
  RF005: "A proposal can't be changed once it exists. Edit it to make a new version.",
  RF006: "This proposal has already moved on. Reload to see where it is.",
  RF007: "This change needs more approvals first.",
  RF008: "The time to approve this has passed. Ask for a fresh proposal.",
  RF009: "Someone already decided this one.",
  RF010: "The change was edited after you opened it. Review the new version.",
  RF011: "Your role can't approve changes.",
  RF012: "This change is outside the automatic approval policy.",
  RF013: "The policy reached its limit for today.",
  RF014: "Writing to this CRM is turned off.",
  RF015: "This change can't be rolled back.",
  RF016: "The write no longer matches what was approved, so it was stopped.",
  RF017: "The audit log can't be changed.",
  RF018: "This invite has expired, was used, or is for a different email address.",
  RF019: "Approved, and waiting for someone to press Apply.",
} as const;

/** The words for a refusal the database raised, or null when the error is something else. */
export function refusal(error: unknown): { code: keyof typeof ERRORS; message: string } | null {
  const code = (error as { code?: string } | null)?.code;
  return code && code in ERRORS ? { code: code as keyof typeof ERRORS, message: ERRORS[code as keyof typeof ERRORS] } : null;
}
