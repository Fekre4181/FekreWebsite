#!/usr/bin/env node
// A folder with an index.ts is an entry. Writes registry.gen.ts beside each group,
// so that nobody edits a shared list. Generated files are not committed.
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// folder: [type of each entry, where that type comes from]
const contracts = "@refinery/contracts", core = "packages/core/src", agents = "packages/agents/src";
const groups = {
  [`${core}/detectors`]: ["Detector", contracts], [`${core}/normalisers`]: ["Normaliser", contracts], [`${core}/fixers`]: ["Fixer", contracts],
  [`${core}/metrics`]: ["Metric", contracts], [`${core}/architecture`]: ["ArchitectureCheck", contracts], [`${core}/monitors`]: ["MonitorKind<any>", contracts],
  [`${core}/matching/keys`]: ["KeyMaker", contracts], [`${core}/matching/features`]: ["PairFeature", contracts],
  [`${agents}/tools`]: ["AgentTool<any>", "../loop/index"], "packages/ui/src/blocks": ["BlockView<any>", "./types"],
  "apps/worker/src/jobs": ["Job<any>", "../job"],
};
for (const [dir, [type, from]] of Object.entries(groups)) {
  const at = join(root, dir);
  if (!existsSync(at)) continue;
  const names = readdirSync(at, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(at, d.name, "index.ts"))).map((d) => d.name).sort();
  writeFileSync(join(at, "registry.gen.ts"), [
    `import type { ${type.replace("<any>", "")} } from "${from}";`,
    ...names.map((n, i) => `import e${i} from "./${n}/index";`),
    `export const registry: readonly ${type}[] = [${names.map((_, i) => `e${i}`).join(", ")}];`, ""].join("\n"));
}
