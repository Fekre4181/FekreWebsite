import type { ArchitectureCheck, Writer } from "@refinery/contracts";
import { active, id, labelOf, same } from "../shared";
/** Does something a writes start b? */
const starts = (a: Writer, b: Writer) => a.writes.find((w) => b.reads.some((r) => same(r, w)));
export default {
  id: "write-loop", version: 1, title: "Automations that set each other off", needs: ["writers"],
  why: "Each one's change starts the next, which burns API limits and leaves records changing for no reason.",
  check(b) {
    const all = active(b).toSorted((x, y) => (x.id < y.id ? -1 : 1)), seen = new Set<string>(), loops: Writer[][] = [];
    // Shortest loop through each writer, so one tangle is reported once and not as every path through it.
    for (const first of all) {
      const queue = [[first]], visited = new Set<Writer>();
      search: while (queue.length) {
        const path = queue.shift()!;
        for (const next of all) {
          if (!starts(path.at(-1)!, next)) continue;
          if (next === first) { const key = path.map((w) => w.id).sort().join("+"); if (!seen.has(key)) { seen.add(key); loops.push(path); } break search; }
          if (!visited.has(next)) { visited.add(next); queue.push([...path, next]); }
        }
      }
    }
    return loops.map((loop) => {
      const fields = loop.map((w, i) => starts(w, loop[(i + 1) % loop.length]!)!), last = loop.at(-1)!;
      return {
        key: `write-loop:${loop.map((w) => w.id).sort().join("+")}`, severity: "high" as const, confidence: 0.8,
        headline: loop.length === 1 ? `"${last.name}" sets itself off` : `${loop.map((w) => `"${w.name}"`).join(" and ")} set each other off`,
        where: fields.map(({ object, field }) => ({ object, field })),
        evidence: loop.map((w, i) => ({ label: w.name, value: `changes ${labelOf(b, fields[i]!)} (${id(fields[i]!)})` })),
        explains: ["value-nonstandard", "sync-disagreement", "deal-stage-regression", "lifecycle-conflict"],
        remedy: {
          summary: "Break the loop at one point.",
          steps: [{ do: `Add a condition to "${last.name}" so that it runs only when ${labelOf(b, fields.at(-1)!)} would really change`, where: last.kind === "integration" ? "integration" as const : "crm" as const, reversible: true }],
          ask: null,
        },
      };
    });
  },
} satisfies ArchitectureCheck;
