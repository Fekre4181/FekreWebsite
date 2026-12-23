import type { ArchitectureCheck } from "@refinery/contracts";
import { id, labelOf, overwritten, same } from "../shared";
export default {
  id: "write-conflict", version: 1, title: "Two systems overwrite the same field", needs: ["fields", "writers"],
  why: "Whichever runs last wins, so a corrected value is wrong again by the next sync.",
  check: (b) => overwritten(b).flatMap(({ field, writers }) => {
    const apps = [...new Set(writers.map((w) => w.app))].sort();
    if (apps.length < 2) return [];
    const label = labelOf(b, field), master = b.masters.find((m) => same(m, field)), flips = b.flips.find((f) => same(f, field));
    const losers = writers.filter((w) => w.app !== master?.app);
    return [{
      key: `write-conflict:${id(field)}`, severity: flips?.records ? "high" as const : "medium" as const,
      // Seen flipping is proof. Two writers alone only make it possible.
      confidence: flips?.records ? 0.95 : 0.7,
      headline: `${apps.join(" and ")} both overwrite ${label} on ${field.object}`, where: [field],
      evidence: [...writers.map((w) => ({ label: w.app, value: w.name })), ...(flips?.records ? [{ label: "Changed back in 30 days", value: `${flips.records} records` }] : []), { label: "Owner of this field", value: master?.app ?? "Nobody has said" }],
      explains: ["value-nonstandard", "sync-disagreement", "picklist-unknown", "lifecycle-conflict", "owner-mismatch"],
      remedy: {
        summary: master ? `Let ${master.app} own ${label}, and stop the others overwriting it.` : `Choose one system to own ${label}, then stop the others overwriting it.`,
        steps: (master ? losers : writers.slice(1)).map((w) => ({ do: `Set "${w.name}" to fill ${label} only when it is empty${master ? "" : ", if its system is not the owner"}`, where: w.kind === "integration" ? "integration" as const : "crm" as const, reversible: true })),
        ask: master ? null : `Which system should be right about ${label}: ${apps.join(" or ")}?`,
      },
    }];
  }),
} satisfies ArchitectureCheck;
