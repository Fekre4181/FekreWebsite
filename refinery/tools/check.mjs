#!/usr/bin/env node
// pnpm check [paths]: types and import direction for everything, tests for the given paths (or all).
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const paths = process.argv.slice(2);
const run = (...a) => spawnSync("pnpm", ["exec", ...a], { cwd: root, stdio: "inherit" }).status === 0;
spawnSync("node", ["tools/registry.mjs"], { cwd: root, stdio: "inherit" });

const allowed = { contracts: [], db: ["contracts"], core: ["contracts"], ui: ["contracts"], agents: ["contracts"], connectors: ["contracts", "db"], testkit: ["contracts", "db", "connectors"] };
const wrong = [];
for (const [pkg, may] of Object.entries(allowed)) {
  for (const f of readdirSync(join(root, "packages", pkg, "src"), { recursive: true })) {
    if (!/\.tsx?$/.test(f) || /\.test\.ts$/.test(f)) continue;
    for (const [, dep] of readFileSync(join(root, "packages", pkg, "src", f), "utf8").matchAll(/from "@refinery\/([a-z]+)/g))
      if (dep !== pkg && !may.includes(dep)) wrong.push(`packages/${pkg}/src/${f} may not import @refinery/${dep}`);
  }
}
if (wrong.length) console.error(wrong.join("\n"));
const ok = [!wrong.length, run("tsc", "--noEmit"), run("tsc", "--noEmit", "-p", "apps/web"), run("vitest", "run", "--passWithNoTests", ...paths)];
process.exit(ok.every(Boolean) ? 0 : 1);
