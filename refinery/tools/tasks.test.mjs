// node --test tools/tasks.test.mjs
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { load, parse, problems, waves } from "./tasks.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const table = (rows, who = "Worker") => `### T · Tests\n**Who.** ${who}.\n\n| ID | Owns | Needs | Build |\n|---|---|---|---|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n`;

test("BUILD.md is a valid plan", () => assert.deepEqual(problems(load()), []));

test("problems are found", () => {
  const bad = (rows) => problems(parse(table(rows))).join("; ");
  assert.match(bad([["T-001", "`a`", "T-009", "x"]]), /unknown task T-009/);
  assert.match(bad([["T-001", "`a`", "T-002", "x"], ["T-002", "`b`", "T-001", "x"]]), /cycle/);
  assert.match(bad([["T-001", "`a/`", "none", "x"], ["T-002", "`a/b.ts`", "none", "x"]]), /both own a\/b\.ts/);
  assert.match(bad([["T-001", "`a`", "none", "x"], ["T-002", "`a`", "none", "x"]]), /both own a/);
  assert.match(bad([["T-001", "a", "none", "x"]]), /owns no path/);
  assert.throws(() => bad([["T-001", "`a`", "none", "x | y"]]), /5 columns/);
});

test("waves follow dependencies", () =>
  assert.deepEqual(waves(parse(table([["T-001", "`a`", "none", "x"], ["T-002", "`b`", "T-001", "x"], ["T-003", "`c`", "none", "x"]]))), [["T-001", "T-003"], ["T-002"]]));

function sandbox(count) {
  const dir = mkdtempSync(join(tmpdir(), "swarm-"));
  const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: "pipe" });
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  git(dir, "init", "-q", "--bare", "remote.git");
  git(dir, "clone", "-q", "remote.git", "seed");
  const app = join(dir, "seed", "refinery"); // nested, as in a monorepo
  mkdirSync(join(app, "tools"), { recursive: true });
  cpSync(join(here, "tasks.mjs"), join(app, "tools/tasks.mjs"));
  const n = (i) => String(i).padStart(3, "0");
  writeFileSync(join(app, "BUILD.md"), table(Array.from({ length: count }, (_, i) => [`T-${n(i + 1)}`, `\`out/${n(i + 1)}.txt\``, "none", "x"])));
  execFileSync("git", ["add", "."], { cwd: app });
  execFileSync("git", ["commit", "-qm", "seed"], { cwd: app, env });
  git(app, "push", "-q", "origin", "HEAD:refs/heads/swarm/main");
  const agent = (i) => { git(dir, "clone", "-q", "remote.git", `a${i}`, "-b", "swarm/main"); return join(dir, `a${i}`, "refinery"); };
  const run = async (cwd, ...a) => (await promisify(execFile)("node", ["tools/tasks.mjs", ...a], { cwd, env })).stdout.trim();
  return { agent, run, git, env };
}

test("agents racing for tasks each get a different one, and all of them land", async () => {
  const agents = 12, { agent, run, git, env } = sandbox(agents);
  const dirs = Array.from({ length: agents }, (_, i) => agent(i));
  const ids = await Promise.all(dirs.map(async (d) => {
    const id = await run(d, "claim");
    mkdirSync(join(d, "out"), { recursive: true });
    writeFileSync(join(d, `out/${id.slice(2)}.txt`), id);
    git(d, "add", ".");
    execFileSync("git", ["commit", "-qm", "work"], { cwd: d, env });
    await run(d, "submit", id);
    await run(d, "land", id);
    return id;
  }));
  assert.equal(new Set(ids).size, agents);
  assert.equal(await run(dirs[0], "status"), `${agents}/${agents} done, 0 claimed, 0 ready`);
});

test("a task cannot land changes outside its paths, or be claimed twice", async () => {
  const { agent, run, git, env } = sandbox(2);
  const d = agent(0);
  await run(d, "claim", "T-001");
  await assert.rejects(run(agent(1), "claim", "T-001"), /claimed/);
  appendFileSync(join(d, "BUILD.md"), "sneaky\n");
  git(d, "add", ".");
  execFileSync("git", ["commit", "-qm", "work"], { cwd: d, env });
  await assert.rejects(run(d, "submit", "T-001"), /outside T-001's paths/);
  await assert.rejects(run(d, "land", "T-001"), /has not been submitted/);
  git(d, "push", "-q", "origin", "HEAD:refs/heads/task/T-001"); // even when a worker skips submit
  execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "x", "-m", "Refinery-Submit: T-001"], { cwd: d, env });
  git(d, "push", "-q", "origin", "HEAD:refs/heads/task/T-001");
  await assert.rejects(run(agent(2), "land", "T-001"), /outside T-001's paths/);
  assert.match(await run(d, "stale", "-1"), /^T-001\t/);
  await run(d, "release", "T-001");
  assert.equal(await run(d, "status"), "0/2 done, 0 claimed, 2 ready");
});

test("the lead reviews, sends back, and lands from its own clone; work sent back cannot land", async () => {
  const { agent, run, git, env } = sandbox(1);
  const worker = agent(0), lead = agent(1);
  const write = (text) => { mkdirSync(join(worker, "out"), { recursive: true }); writeFileSync(join(worker, "out/001.txt"), text); git(worker, "add", "."); execFileSync("git", ["commit", "-qm", "work"], { cwd: worker, env }); };
  await run(worker, "claim");
  write("v1");
  assert.equal(await run(lead, "review"), "");
  await run(worker, "submit", "T-001");
  assert.match(await run(lead, "review"), /^T-001\t/);
  await run(lead, "reject", "T-001", "wrong", "text");
  assert.equal(await run(lead, "review"), "");
  await assert.rejects(run(lead, "land", "T-001"), /has not been submitted/);
  git(worker, "pull", "-q", "origin", "task/T-001");
  assert.match(git(worker, "log", "-1", "--format=%s"), /changes needed: wrong text/);
  write("v2");
  await run(worker, "submit", "T-001");
  await run(lead, "land", "T-001");
  assert.equal(git(lead, "show", "origin/swarm/main:refinery/out/001.txt"), "v2");
});

test("a worker is never handed a lead task", async () => {
  const [lead] = parse(table([["T-001", "`a`", "none", "x"]], "Lead"));
  assert.equal(lead.family.recipe[0], "**Who.** Lead.");
  const { agent, run, git, env } = sandbox(1);
  const d = agent(0);
  writeFileSync(join(d, "BUILD.md"), table([["T-001", "`a`", "none", "x"]], "Lead"));
  git(d, "add", "."); execFileSync("git", ["commit", "-qm", "lead"], { cwd: d, env });
  await assert.rejects(run(d, "claim"), /nothing to claim/);
  assert.equal(await run(d, "claim", "T-001"), "T-001");
});
