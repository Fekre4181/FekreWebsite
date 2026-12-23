import assert from "node:assert/strict";
import { test } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { runAgent, type AgentContext, type Tier } from "./index";

const tier: Tier = { model: "test-model", effort: "low", maxTokens: 1000, serverFallback: true, usd: { input: 1, output: 10, cacheRead: 0.1, cacheWrite: 1.25 } };
const usage = { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const say = (stop_reason: string, ...content: unknown[]) => ({ stop_reason, content, usage });
const json = (v: unknown) => ({ type: "text", text: JSON.stringify(v) });
const use = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });
const Out = z.object({ n: z.number().min(0).max(1), why: z.string().max(5) });

function setup(replies: unknown[], budget = 1) {
  const sent: any[] = [];
  let spent = 0;
  const client = { beta: { messages: {
    countTokens: async () => ({ input_tokens: 100 }),
    stream: (p: any) => { sent.push(structuredClone(p)); const r = replies.shift(); return { finalMessage: async () => { if (r instanceof Error) throw r; return r; } }; },
  } } } as unknown as Anthropic;
  const ctx: AgentContext = { orgId: "o", runId: "r", signal: new AbortController().signal, record: async () => {},
    reserve: async (x) => (spent + x > budget ? false : ((spent += x), true)), settle: async (r, a) => { spent += a - r; } };
  let ran = 0;
  const tools = [{ name: "add", description: "d", input: z.object({ a: z.number().int().max(9) }), run: async ({ a }: { a: number }) => { ran++; if (a === 0) throw new Error("secret detail"); return a + 1; } }];
  return { sent, spent: () => spent, ran: () => ran, go: (maxTurns = 5) => runAgent(client, { system: "s", tier, tools, output: Out, maxTurns, task: "t" }, ctx) };
}

test("returns validated output and settles to the real cost", async () => {
  const s = setup([say("end_turn", json({ n: 0.5, why: "ok" }))]);
  assert.deepEqual(await s.go(), { ok: true, value: { n: 0.5, why: "ok" } });
  assert.ok(Math.abs(s.spent() - 0.0006) < 1e-9);
});
test("sends no schema keyword that the API rejects", async () => {
  const s = setup([say("end_turn", json({ n: 0, why: "" }))]);
  await s.go();
  for (const schema of [s.sent[0].output_config.format.schema, s.sent[0].tools[0].input_schema])
    for (const k of ["minimum", "maximum", "maxLength", "exclusiveMinimum"]) assert.ok(!JSON.stringify(schema).includes(`"${k}":`), k);
});
test("enforces those limits itself", async () => {
  assert.deepEqual(await setup([say("end_turn", json({ n: 7, why: "ok" }))]).go(), { ok: false, reason: "schema" });
});
test("answers every tool call in one message, and hides internal errors", async () => {
  const s = setup([say("tool_use", use("1", "add", { a: 1 }), use("2", "add", { a: 99 }), use("3", "nope", {}), use("4", "add", { a: 0 })), say("end_turn", json({ n: 1, why: "" }))]);
  assert.equal((await s.go()).ok, true);
  const results = s.sent[1].messages.at(-1).content;
  assert.deepEqual(results.map((r: any) => [r.tool_use_id, r.is_error ?? false]), [["1", false], ["2", true], ["3", true], ["4", true]]);
  assert.ok(!JSON.stringify(results).includes("secret detail"));
  assert.equal(s.ran(), 2);
});
test("runs no tool from a refused, truncated or schema-failed turn", async () => {
  for (const [stop, reason] of [["refusal", "refusal"], ["max_tokens", "truncated"]] as const) {
    const s = setup([say(stop, use("1", "add", { a: 1 }))]);
    assert.deepEqual(await s.go(), { ok: false, reason });
    assert.equal(s.ran(), 0);
  }
  const s = setup([say("schema_enforcement_failed", use("1", "add", { a: 1 })), say("schema_enforcement_failed")]);
  assert.deepEqual(await s.go(), { ok: false, reason: "schema" });
  assert.equal(s.ran(), 0);
});
test("stops before a call it cannot afford", async () => {
  const s = setup([], 0.001);
  assert.deepEqual(await s.go(), { ok: false, reason: "budget" });
  assert.equal(s.sent.length, 0);
});
test("keeps the reservation when a call dies", async () => {
  const s = setup([new Error("network")]);
  await assert.rejects(s.go(), /network/);
  assert.ok(s.spent() > 0.01);
});
test("stops at the turn limit", async () => {
  const s = setup(Array.from({ length: 3 }, () => say("tool_use", use("1", "add", { a: 1 }))));
  assert.deepEqual(await s.go(3), { ok: false, reason: "turns" });
});
