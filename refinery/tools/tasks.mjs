#!/usr/bin/env node
// Task tool for the build swarm. Reads the task tables in BUILD.md and plan/*.md.
// No dependencies. The only shared state is Git:
//   done     a commit on the integration branch with the trailer "Refinery-Task: <ID>"
//   claimed  a remote branch task/<ID>; creating it is atomic, so only one agent wins
//   submitted  that branch ends in a commit with the trailer "Refinery-Submit: <ID>"
// Workers use claim, card and submit. The lead uses review, land, reject and stale.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const INTEGRATION = process.env.REFINERY_BRANCH ?? "swarm/main";
const REMOTE = process.env.REFINERY_REMOTE ?? "origin";

export function parse(text, source = "BUILD.md") {
  const tasks = [];
  let family = null;
  for (const line of text.split("\n")) {
    const head = line.match(/^### ([A-Z][A-Z0-9]*) · (.+)$/);
    if (head) { family = { id: head[1], title: head[2], recipe: [] }; continue; }
    if (/^#{1,3} /.test(line)) { family = null; continue; }
    if (!family) continue;
    if (!line.startsWith("|")) { family.recipe.push(line); continue; }
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells[0] === "ID" || /^-+$/.test(cells[0])) continue;
    if (cells.length !== 4) throw new Error(`${source}: ${cells[0]} has ${cells.length} columns, not 4`);
    const [id, owns, needs, build] = cells;
    if (!new RegExp(`^${family.id}-\\d{3}$`).test(id)) throw new Error(`${source}: bad id "${id}" in family ${family.id}`);
    tasks.push({
      id, family, build, source,
      owns: [...owns.matchAll(/`([^`]+)`/g)].map((m) => m[1]),
      needs: needs === "none" ? [] : needs.split(",").map((s) => s.trim()),
    });
  }
  return tasks;
}

export function load(dir = root) {
  const files = ["BUILD.md", ...(existsSync(join(dir, "plan")) ? readdirSync(join(dir, "plan")).filter((f) => f.endsWith(".md")).sort().map((f) => `plan/${f}`) : [])];
  const tasks = files.flatMap((f) => parse(readFileSync(join(dir, f), "utf8"), f));
  for (const t of tasks) {
    // "DET-*" means the whole family.
    t.needs = [...new Set(t.needs.flatMap((n) => n.endsWith("-*") ? tasks.filter((o) => o.family.id === n.slice(0, -2) && o.id !== t.id).map((o) => o.id) || [n] : [n]))];
  }
  return tasks;
}

const isLead = (t) => t.family.recipe.some((l) => l.startsWith("**Who.** Lead"));
const covers = (owned, path) => owned.endsWith("/") ? path.startsWith(owned) : path === owned;

export function problems(tasks) {
  const out = [];
  const byId = new Map();
  for (const t of tasks) {
    if (byId.has(t.id)) out.push(`${t.id} is defined twice`);
    byId.set(t.id, t);
    if (!t.owns.length) out.push(`${t.id} owns no path`);
  }
  for (const t of tasks) for (const n of t.needs) if (!byId.has(n)) out.push(`${t.id} needs unknown task ${n}`);
  const owners = tasks.flatMap((t) => t.owns.map((path) => ({ path, id: t.id }))).sort((a, b) => (a.path < b.path ? -1 : 1));
  for (const a of owners) for (const b of owners) {
    if (a !== b && (a.path === b.path ? a.id < b.id : covers(a.path, b.path))) out.push(`${a.id} and ${b.id} both own ${b.path}`);
  }
  if (!out.length && waves(tasks).flat().length !== tasks.length) out.push("the dependency graph has a cycle");
  return out;
}

export function waves(tasks, done = new Set()) {
  const seen = new Set(done), out = [];
  let left = tasks.filter((t) => !seen.has(t.id));
  while (left.length) {
    const now = left.filter((t) => t.needs.every((n) => seen.has(n)));
    if (!now.length) break;
    out.push(now.map((t) => t.id));
    for (const t of now) seen.add(t.id);
    left = left.filter((t) => !seen.has(t.id));
  }
  return out;
}

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const tryGit = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
const fetch = () => git("fetch", "--quiet", "--prune", REMOTE);
const base = () => `${REMOTE}/${INTEGRATION}`;
const doneIds = () => new Set(git("log", base(), "--format=%(trailers:key=Refinery-Task,valueonly,separator=%x0A)").split("\n").map((s) => s.trim()).filter(Boolean));
const claims = () => new Map(git("for-each-ref", `refs/remotes/${REMOTE}/task/`, "--format=%(refname) %(committerdate:unix)")
  .split("\n").filter(Boolean).map((l) => { const [ref, at] = l.split(" "); return [ref.split("/").at(-1), Number(at)]; }));
function die(message) { console.error(message); process.exit(1); }

function ready(tasks) {
  const done = doneIds(), taken = claims();
  // Unblock the most work first.
  const weight = new Map(tasks.map((t) => [t.id, 0]));
  for (const t of tasks) for (const n of t.needs) weight.set(n, (weight.get(n) ?? 0) + 1);
  return tasks.filter((t) => !done.has(t.id) && !taken.has(t.id) && t.needs.every((n) => done.has(n)))
    .sort((a, b) => weight.get(b.id) - weight.get(a.id) || (a.id < b.id ? -1 : 1));
}

const commands = {
  validate(tasks) {
    const bad = problems(tasks);
    if (bad.length) die(bad.join("\n"));
    console.log(`${tasks.length} tasks, no problems`);
  },
  waves(tasks) {
    waves(tasks).forEach((w, i) => console.log(`${String(i + 1).padStart(2)}  ${String(w.length).padStart(3)} tasks  ${w.slice(0, 8).join(" ")}${w.length > 8 ? " ..." : ""}`));
  },
  json(tasks) { console.log(JSON.stringify(tasks.map(({ family, ...t }) => ({ ...t, family: family.id })), null, 2)); },
  ready(tasks) { fetch(); for (const t of ready(tasks)) console.log(`${t.id}\t${t.owns.join(" ")}`); },
  card(tasks, id) {
    const t = find(tasks, id);
    console.log([`# ${t.id} (${t.family.title})`, "", t.build, "", "You own, and may change, only:", ...t.owns.map((p) => `- ${p}`), `- notes/${t.id}.md`, "",
      `Finished before you: ${t.needs.join(", ") || "nothing"}`, "", "## Recipe for this family", t.family.recipe.join("\n").trim(), "",
      "Read BUILD.md section 2 (invariants) and section 13 (how to work) before you start.",
      `When it works: commit, then run: node tools/tasks.mjs submit ${t.id}`].join("\n"));
  },
  claim(tasks, id) {
    fetch();
    const open = ready(tasks);
    // Lead tasks must be asked for by name, so a worker never picks one up.
    const queue = id ? [find(tasks, id)] : open.filter((t) => !isLead(t));
    if (id && !open.some((t) => t.id === id)) die(`${id} is done, claimed, or blocked`);
    for (const t of queue) {
      // A new commit, so that its date is the time of the claim.
      const commit = git("commit-tree", `${base()}^{tree}`, "-p", base(), "-m", `claim ${t.id} ${process.pid}-${Math.random()}`);
      // The empty lease means "only if this branch does not exist yet".
      if (tryGit("push", "--quiet", `--force-with-lease=refs/heads/task/${t.id}:`, REMOTE, `${commit}:refs/heads/task/${t.id}`).status !== 0) continue;
      git("checkout", "--quiet", "-B", `task/${t.id}`, commit);
      console.log(t.id);
      return;
    }
    die("nothing to claim");
  },
  submit(tasks, id) {
    const t = find(tasks, id), branch = `task/${id}`;
    if (git("status", "--porcelain")) die("commit your work first");
    if (git("branch", "--show-current") !== branch) die(`check out ${branch} first`);
    fetch();
    const { changed, outside } = scope(t, "HEAD");
    if (!changed.length) die("nothing to submit");
    if (outside.length) die(`outside ${id}'s paths:\n${outside.join("\n")}`);
    if (!check(t)) die("checks failed; nothing was submitted");
    git("commit", "--quiet", "--allow-empty", "-m", `submit ${id}`, "-m", `Refinery-Submit: ${id}`);
    git("push", "--quiet", REMOTE, `HEAD:refs/heads/${branch}`);
    console.log(`${id} submitted for review`);
  },
  review() {
    fetch();
    for (const id of claims().keys()) if (submitted(id)) console.log(`${id}\tgit diff ${base()}...${REMOTE}/task/${id}`);
  },
  // Sends work back: the branch stays claimed by its worker, with the reason on top.
  reject(tasks, id, ...why) {
    find(tasks, id); fetch();
    if (!why.length) die("say what must change");
    const tip = `${REMOTE}/task/${id}`;
    const commit = git("commit-tree", `${tip}^{tree}`, "-p", tip, "-m", `changes needed: ${why.join(" ")}`);
    git("push", "--quiet", REMOTE, `${commit}:refs/heads/task/${id}`);
    console.log(`${id} sent back`);
  },
  land(tasks, id) {
    const t = find(tasks, id), branch = `task/${id}`;
    if (git("status", "--porcelain")) die("commit your work first");
    fetch();
    // What landed must be what was pushed, so review and land see the same commit.
    const tip = git("rev-parse", `${REMOTE}/${branch}`);
    if (!submitted(id)) die(`${id} has not been submitted`);
    const start = git("rev-parse", "--abbrev-ref", "HEAD") === "HEAD" ? git("rev-parse", "HEAD") : git("rev-parse", "--abbrev-ref", "HEAD");
    for (let attempt = 1; attempt <= 20; attempt++) {
      fetch();
      if (doneIds().has(id)) die(`${id} has already landed`);
      const { changed, outside } = scope(t, tip);
      if (!changed.length) die("nothing to land");
      if (outside.length) die(`outside ${id}'s paths:\n${outside.join("\n")}`);
      git("checkout", "--quiet", "--detach", base());
      const merged = tryGit("merge", "--squash", "--quiet", tip);
      if (merged.status !== 0) { tryGit("reset", "--quiet", "--hard"); git("checkout", "--quiet", start); die(`conflict: ${merged.stdout}${merged.stderr}`); }
      git("commit", "--quiet", "-m", `${id}: ${t.family.title}`, "-m", `Refinery-Task: ${id}`);
      // Check once. Later attempts only pick up other agents' disjoint files.
      if (attempt === 1 && !check(t)) { git("checkout", "--quiet", start); die("checks failed; nothing was pushed"); }
      if (tryGit("push", "--quiet", REMOTE, `HEAD:refs/heads/${INTEGRATION}`).status === 0) {
        tryGit("push", "--quiet", REMOTE, `:refs/heads/${branch}`);
        console.log(`${id} landed`);
        return;
      }
      git("checkout", "--quiet", start);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.random() * 400 * attempt);
    }
    die("the integration branch kept moving; run land again");
  },
  release(tasks, id) { find(tasks, id); git("push", "--quiet", REMOTE, `:refs/heads/task/${id}`); console.log(`${id} released`); },
  stale(tasks, minutes = "90") {
    fetch();
    const limit = Date.now() / 1000 - Number(minutes) * 60;
    for (const [id, at] of claims()) if (at < limit) console.log(`${id}\tquiet for ${Math.round((Date.now() / 1000 - at) / 60)} min`);
  },
  status(tasks) {
    fetch();
    const done = doneIds(), known = tasks.filter((t) => done.has(t.id)).length;
    console.log(`${known}/${tasks.length} done, ${claims().size} claimed, ${ready(tasks).length} ready`);
  },
};

function submitted(id) { return git("log", "-1", `${REMOTE}/task/${id}`, "--format=%(trailers:key=Refinery-Submit,valueonly)").trim() === id; }
function scope(t, tip) {
  const prefix = git("rev-parse", "--show-prefix");
  const changed = git("diff", "--name-only", "--no-renames", `${base()}...${tip}`, "--", ":/").split("\n").filter(Boolean);
  const outside = changed.filter((p) => !(p.startsWith(prefix) && [...t.owns, `notes/${t.id}.md`].some((o) => covers(o, p.slice(prefix.length)))));
  return { changed, outside };
}
function check(t) {
  const manifest = join(root, "package.json");
  if (!existsSync(manifest) || !JSON.parse(readFileSync(manifest, "utf8")).scripts?.check) {
    console.error("no `pnpm check` script yet; landing unchecked");
    return true;
  }
  return spawnSync("pnpm", ["check", ...t.owns], { cwd: root, stdio: "inherit" }).status === 0;
}
function find(tasks, id) { return tasks.find((t) => t.id === id) ?? die(`unknown task ${id}`); }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name = "", ...args] = process.argv.slice(2);
  if (!Object.hasOwn(commands, name)) die(`usage: tasks.mjs ${Object.keys(commands).join(" | ")}`);
  commands[name](load(), ...args);
}
