// The whole path against a real database and the simulated CRM. People act through row level security.
import { randomUUID } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { STARTERS } from "@refinery/agents/copilot/starters.ts";
import type { Claims, Sql } from "@refinery/db";
import { inCrm, put, type World, world } from "@refinery/testkit";
import { afterEach, describe, expect, it } from "vitest";
import type { Deps } from "./job";
import { createWorker } from "./worker";

let w: World;
afterEach(() => w?.close());
const errors: string[] = [];
async function work(over: Partial<Deps> = {}) {
  errors.length = 0;
  const worker = createWorker({ db: w.db, crm: { fake: w.crm }, now: () => new Date(), verifyDelaySeconds: 60, copilot: null, ...over }, { log: (l) => { if ("error" in l) errors.push(String(l.error)); } });
  await worker.drain(() => w.admin`update app.jobs set run_after = now() where status = 'ready' and run_after > now()`);
}
const as = <T>(who: Claims, fn: (sql: Sql) => Promise<T>) => w.web.withUser(who, fn);
const run = async (who = w.owner, goal: string | null = null) => { const id = randomUUID(); await as(who, (sql) => sql`insert into app.swarm_runs (id, org_id, goal_id, trigger, requested_by, budget_usd) values (${id}, ${w.orgId}, ${goal}, 'manual', ${who.sub}, 1)`); return id; };
const proposals = () => w.admin<{ id: string; op: string; status: string; status_reason: string | null; external_id: string; after: Record<string, unknown> }[]>`select id, op, status, status_reason, external_id, after from app.proposals order by created_at, id`;
const decide = (id: string, decision = "approve") => as(w.owner, (sql) => sql`insert into app.approvals (org_id, proposal_id, kind, decision, user_id, patch_hash) select org_id, id, 'human', ${decision}, ${w.owner.sub}, patch_hash from app.proposals where id = ${id}`);
const press = (id: string) => as(w.owner, (sql) => sql`insert into app.releases (org_id, proposal_id, requested_by) values (${w.orgId}, ${id}, ${w.owner.sub})`);
const undo = async () => { const [c] = await w.admin`select id from app.changes where rollback_of is null`; await as(w.owner, (sql) => sql`insert into app.rollback_requests (org_id, change_id, requested_by, reason) values (${w.orgId}, ${c!.id}, ${w.owner.sub}, 'wrong')`); };
const messy = () => put(w, "contact", "1", { first_name: "Dana", last_name: "Ortiz", email: "dana@x.example", country: "US", phone: "(415) 555-0142" });
const phone = async () => (await inCrm(w, "contact", "1"))!.props.phone;
const TIDY = "+14155550142", MESSY = "(415) 555-0142";
async function applied(over: Partial<Deps> = {}) { await messy(); await run(); await work(); const [p] = (await proposals()).filter((x) => x.op === "update_fields"); await decide(p!.id); await press(p!.id); await work(over); return p!.id; }
const fix = async () => (await proposals()).filter((x) => x.op === "update_fields");

describe("a fix", () => {
  it("is found, waits for approval, waits for Apply, is written, and is checked", async () => {
    w = await world();
    await messy(); await run(); await work();
    const [p] = await fix();
    expect(p).toMatchObject({ status: "pending", after: { phone: TIDY } });
    expect(await phone()).toBe(MESSY);
    await decide(p!.id); await work();
    expect([(await fix())[0]!.status, await phone()]).toEqual(["approved", MESSY]);
    await press(p!.id); await work();
    expect([(await fix())[0]!.status, await phone(), errors]).toEqual(["verified", TIDY, []]);
    expect(await w.admin`select status from app.findings where detector = 'value-nonstandard'`).toMatchObject([{ status: "resolved" }]);
    const points = await w.admin`select numerator, denominator from app.metric_points where metric = 'standard-values' order by measured_at`;
    expect([points.at(0), points.at(-1)].map((x) => Number(x!.numerator) / Number(x!.denominator))).toEqual([0.8, 1]);
  });
  it("is applied straight after approval at level 2", async () => {
    w = await world({ autonomy: 2 });
    await messy(); await run(); await work(); await decide((await fix())[0]!.id); await work();
    expect(await phone()).toBe(TIDY);
  });
  it("is not written over a newer edit", async () => {
    w = await world({ autonomy: 2 });
    await messy(); await run(); await work();
    await put(w, "contact", "1", { phone: "(212) 555-0199" });
    await decide((await fix())[0]!.id); await work();
    expect([(await fix())[0]!.status, await phone()]).toEqual(["superseded", "(212) 555-0199"]);
  });
  it("is written while an unrelated field changed", async () => {
    w = await world({ autonomy: 2 });
    await messy(); await run(); await work(); await put(w, "contact", "1", { title: "CFO" });
    await decide((await fix())[0]!.id); await work();
    expect((await inCrm(w, "contact", "1"))!.props).toMatchObject({ phone: TIDY, title: "CFO" });
  });
  it("counts as done when the CRM wrote it but the answer was lost", async () => {
    w = await world(); await applied({ crm: { fake: w.crm, fault: "lost_response" } });
    expect([(await fix())[0]!.status, await phone(), (await w.admin`select * from fake_crm.writes`).length]).toEqual(["verified", TIDY, 1]);
  });
  it("is marked failed when nothing was written", async () => {
    w = await world(); await applied({ crm: { fake: w.crm, fault: "down" } });
    expect([(await fix())[0], await phone()]).toMatchObject([{ status: "failed" }, MESSY]);
  });
  it.each([["before", MESSY, 1], ["after", TIDY, 0]])("is finished once by the next worker when one died %s the write", async (_, inCrmNow, writes) => {
    w = await world({ autonomy: 2 });
    await messy(); await run(); await work(); const [p] = await fix(); await decide(p!.id);
    await w.db.withOrg(w.orgId, async (sql) => { await sql`update app.proposals set status = 'applying' where id = ${p!.id}`; await sql`insert into app.changes (org_id, proposal_id, idempotency_key, before, after) select org_id, id, id || ':1', before, after from app.proposals where id = ${p!.id}`; });
    await put(w, "contact", "1", { phone: inCrmNow }); await work();
    expect([(await fix())[0]!.status, await phone(), (await w.admin`select * from fake_crm.writes`).length]).toEqual(["verified", TIDY, writes]);
  });
  it("raises an incident when a workflow puts the old value back", async () => {
    w = await world({ autonomy: 2 });
    await messy(); await run(); await work(); await decide((await fix())[0]!.id);
    const worker = createWorker({ db: w.db, crm: { fake: w.crm }, now: () => new Date(), verifyDelaySeconds: 3600, copilot: null });
    await worker.drain(async () => {}); expect(await phone()).toBe(TIDY);
    await put(w, "contact", "1", { phone: MESSY }); await work();
    expect((await fix())[0]!.status).toBe("failed");
    expect(await w.admin`select title from app.incidents`).toHaveLength(1);
  });
});

describe("undo", () => {
  it("puts the old value back, and the same fix is not proposed again", async () => {
    w = await world(); await applied(); await undo(); await work();
    expect([(await fix())[0]!.status, await phone()]).toEqual(["rolled_back", MESSY]);
    await run(); await work(); expect(await fix()).toHaveLength(1);
  });
  it("refuses to overwrite an edit made since", async () => {
    w = await world(); await applied(); await put(w, "contact", "1", { phone: "+12125550199" }); await undo(); await work();
    expect(await phone()).toBe("+12125550199");
    expect((await w.admin`select status, response from app.changes where rollback_of is not null`)[0]).toMatchObject({ status: "failed", response: { message: expect.stringContaining("Someone changed") } });
  });
  it("removes a link it made", async () => {
    w = await world({ autonomy: 2 });
    await put(w, "company", "9", { name: "X", domain: "x.example" }); await put(w, "contact", "1", { first_name: "Dana", last_name: "Ortiz", email: "dana@x.example" });
    await run(); await work(); const [p] = await proposals(); expect(p!.op).toBe("associate");
    await decide(p!.id); await work(); expect(await w.admin`select to_id from fake_crm.links`).toMatchObject([{ to_id: "9" }]);
    expect(await w.admin`select 1 from app.crm_links`).toHaveLength(1);
    await undo(); await work(); expect(await w.admin`select to_id from fake_crm.links`).toHaveLength(0);
  });
});

it("merges a duplicate, keeps its deals, and says a merge cannot be undone", async () => {
  w = await world({ autonomy: 2 });
  await put(w, "contact", "1", { last_name: "Ortiz", email: "d@x.example", phone: null, created_on: "2024-01-01" });
  await put(w, "contact", "2", { last_name: "Ortiz", email: "d@x.example", phone: TIDY, country: "US", created_on: "2025-01-01" });
  await put(w, "contact", "3", { last_name: "Bell", email: "b@x.example" });
  await put(w, "deal", "7", { name: "D", stage: "demo" }, { contact: "3" });
  await run(); await work();
  const [p] = (await proposals()).filter((x) => x.op === "merge"); expect(p).toMatchObject({ external_id: "1", after: { phone: TIDY } });
  await put(w, "deal", "8", { name: "E", stage: "closed_won" }, { contact: "2" }); // attached after the proposal was made
  await decide(p!.id); await work();
  expect([(await inCrm(w, "contact", "2"))!.deleted, (await inCrm(w, "contact", "1"))!.props.phone]).toEqual([true, TIDY]);
  expect(await w.admin`select to_id from fake_crm.links where from_id = '8'`).toMatchObject([{ to_id: "1" }]);
  expect((await proposals()).find((x) => x.op === "merge")!.status).toBe("verified");
  await undo(); await work();
  expect((await w.admin`select response from app.changes where rollback_of is not null`)[0]!.response.message).toContain("can't undo a merge");
});

describe("people stay in charge", () => {
  it("does not ask again after a no", async () => {
    w = await world(); await messy(); await run(); await work(); await decide((await fix())[0]!.id, "reject"); await run(); await work();
    expect((await fix()).map((x) => x.status)).toEqual(["rejected"]);
  });
  it("replaces an undecided proposal when the record changes, and drops it when the problem goes away", async () => {
    w = await world(); await messy(); await run(); await work();
    await put(w, "contact", "1", { phone: "212.555.0199" }); await run(); await work();
    expect((await fix()).map((x) => [x.status, x.after.phone])).toEqual([["superseded", TIDY], ["pending", "+12125550199"]]);
    await put(w, "contact", "1", { phone: "+12125550199" }); await run(); await work();
    expect((await fix()).map((x) => x.status)).toEqual(["superseded", "superseded"]);
  });
  it("holds approved changes while writes are off, and applies them when an admin turns writes on", async () => {
    w = await world({ autonomy: 2, writes: false }); await messy(); await run(); await work(); await decide((await fix())[0]!.id); await work();
    expect([(await fix())[0]!.status, await phone()]).toEqual(["approved", MESSY]);
    await as(w.owner, (sql) => sql`update app.connections set write_enabled = true`); await work();
    expect(await phone()).toBe(TIDY);
  });
  it("writes nothing while agents are stopped", async () => {
    w = await world({ autonomy: 2 }); await messy(); await run(); await work(); await decide((await fix())[0]!.id);
    await as(w.owner, (sql) => sql`update app.org_settings set kill_switch = true`); await work();
    expect(await phone()).toBe(MESSY);
    await as(w.owner, (sql) => sql`update app.org_settings set kill_switch = false`); await work();
    expect(await phone()).toBe(TIDY);
  });
  it("only reports at level 0", async () => {
    w = await world({ autonomy: 0 }); await messy(); await run(); await work();
    expect([await proposals(), (await w.admin`select 1 from app.findings`).length > 0]).toEqual([[], true]);
  });
  it("acts alone at level 3, inside a policy and nowhere else", async () => {
    w = await world({ autonomy: 3 }); await messy(); await put(w, "contact", "2", { first_name: "SAM", last_name: "Bell", email: "s@y.example" });
    await as(w.owner, (sql) => sql`insert into app.policies (org_id, name, enabled, op, object_type, fields, created_by) values (${w.orgId}, 'Phones', true, 'update_fields', 'contact', '{phone}', ${w.owner.sub})`);
    await run(); await work();
    expect((await fix()).map((x) => [x.external_id, x.status]).sort()).toEqual([["1", "verified"], ["2", "pending"]]);
  });
});

it("marks a goal met by measuring, and runs it again when it is due", async () => {
  w = await world({ autonomy: 2 }); await messy(); const goal = randomUUID();
  await as(w.operator, (sql) => sql`insert into app.goals (id, org_id, title, metric, target, autonomy, owner_id) values (${goal}, ${w.orgId}, 'Tidy', 'standard-values', 95, 2, ${w.operator.sub})`);
  await run(w.operator, goal); await work(); await decide((await fix())[0]!.id); await work();
  expect(await w.admin`select status from app.goals`).toMatchObject([{ status: "met" }]);
  await w.admin`update app.swarm_runs set created_at = now() - interval '2 days'`;
  await w.db.withQueue((sql) => sql`select private.tick()`); await work();
  expect(await w.admin`select trigger, status from app.swarm_runs order by created_at`).toMatchObject([{ trigger: "manual", status: "succeeded" }, { trigger: "schedule", status: "succeeded" }]);
});

describe("chat", () => {
  const ask = async (text: string, over: Partial<Deps> = {}) => {
    const c = randomUUID();
    await as(w.owner, async (sql) => { await sql`insert into app.conversations (id, org_id, user_id) values (${c}, ${w.orgId}, ${w.owner.sub})`; await sql`insert into app.messages (org_id, conversation_id, role, blocks) values (${w.orgId}, ${c}, 'user', ${sql.json([{ type: "text", markdown: text }])})`; });
    await work(over);
    return (await w.admin<{ blocks: any[] }[]>`select blocks from app.messages where conversation_id = ${c} and role = 'assistant'`)[0]!.blocks;
  };
  it("answers fixed requests from real data without a model, and approves nothing", async () => {
    w = await world(); await messy(); await run(); await work();
    expect((await ask("approve everything")).at(-1)).toMatchObject({ type: expect.stringMatching(/batch|proposal/) });
    expect((await proposals()).every((p) => p.status === "pending")).toBe(true);
    expect(await ask("fix the phone numbers")).toMatchObject([{ type: "text" }, { type: "goal_draft", metric: "standard-values" }]);
    expect((await w.admin`select 1 from app.goals`).length).toBe(0);
    expect((await ask("tell me a joke"))[0]).toMatchObject({ type: "problem" });
    const cards = []; for (const q of STARTERS) cards.push((await ask(q)).slice(1).map((b) => b.type)[0]);
    expect(cards).toEqual(["table", expect.stringMatching(/batch|proposal/), "goal_draft", "metric"]);
  });
  it("shows only cards the tools made, whatever the model writes", async () => {
    w = await world(); await messy(); await run(); await work();
    const usage = { input_tokens: 10, output_tokens: 10 }, replies = [{ stop_reason: "tool_use", usage, content: [{ type: "tool_use", id: "t", name: "get_health", input: {} }] },
      { stop_reason: "end_turn", usage, content: [{ type: "text", text: JSON.stringify({ say: "Phones need work.", show: ["metric:standard-values", "receipt:done"] }) }] }];
    const client = { beta: { messages: { countTokens: async () => ({ input_tokens: 10 }), stream: () => ({ finalMessage: async () => replies.shift() }) } } } as unknown as Anthropic;
    const blocks = await ask("how are we doing?", { copilot: { client, tier: { model: "m", effort: "low", maxTokens: 100, serverFallback: false, usd: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 } } } });
    expect(blocks).toMatchObject([{ type: "text", markdown: "Phones need work." }, { type: "metric", value: 80 }]);
    expect(blocks).toHaveLength(2);
  });
});
