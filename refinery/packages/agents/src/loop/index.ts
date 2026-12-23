// The one loop every agent uses (BUILD.md 7.3). loop.test.ts runs it against a fake client.
import Anthropic from "@anthropic-ai/sdk";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import { z } from "zod";

// The API rejects minimum, maxLength and similar keywords, so they are moved into
// descriptions here and enforced by Zod on the way back. Never put z.record() in a
// tool input or an output: it comes back as {} without an error.
const wire = (schema: z.ZodType) => transformJSONSchema(z.toJSONSchema(schema) as Parameters<typeof transformJSONSchema>[0]);

type Msg = Anthropic.Beta.BetaMessageParam;

export interface AgentTool<I = unknown> {
  name: string;
  description: string;
  input: z.ZodType<I>;
  run(input: I, ctx: AgentContext): Promise<unknown>;
}
export interface Tier {
  model: string;                                   // from env, never from a literal in code
  effort: "low" | "medium" | "high";
  maxTokens: number;
  serverFallback: boolean;                         // false where the model has no server-side fallback
  usd: { input: number; output: number; cacheRead: number; cacheWrite: number }; // per million tokens
}
export interface AgentContext {
  orgId: string;
  runId: string | null;                            // null for chat, which has no run
  signal: AbortSignal;                             // fires when the job lease is lost or the run is stopped
  reserve(usd: number): Promise<boolean>;          // private.reserve_spend
  settle(reserved: number, actual: number): Promise<void>;
  record(step: { kind: "model" | "tool" | "error"; summary: string; detail?: unknown }): Promise<void>;
}
export type Outcome<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "budget" | "turns" | "refusal" | "schema" | "truncated" | "stopped" };

export async function runAgent<T>(client: Anthropic, spec: {
  system: string;                                  // frozen text: no dates, no ids, no org names
  tier: Tier; tools: AgentTool<any>[]; output: z.ZodType<T>; maxTurns: number; task: string;
  history?: Msg[];                                 // earlier turns, text only
}, ctx: AgentContext): Promise<Outcome<T>> {
  const { tier } = spec;
  const tools: Anthropic.Beta.BetaTool[] = spec.tools.map((t) => ({
    name: t.name, description: t.description, strict: true,
    input_schema: wire(t.input) as Anthropic.Beta.BetaTool.InputSchema,
  }));
  const messages: Msg[] = [...(spec.history ?? []), { role: "user", content: spec.task }];  // append-only from here on
  let schemaRetries = 0;

  for (let turn = 0; turn < spec.maxTurns; turn++) {
    if (ctx.signal.aborted) return { ok: false, reason: "stopped" };
    const params = {
      model: tier.model, system: spec.system, messages, tools,
      cache_control: { type: "ephemeral" as const },
      output_config: { effort: tier.effort, format: { type: "json_schema" as const, schema: wire(spec.output) as Record<string, unknown> } },
    };
    const { input_tokens } = await client.beta.messages.countTokens(params, { signal: ctx.signal });
    const worst = (input_tokens * tier.usd.cacheWrite + tier.maxTokens * tier.usd.output) / 1e6;
    if (!(await ctx.reserve(worst))) return { ok: false, reason: "budget" };

    let actual = worst;                            // if the call dies midway, keep the whole reservation
    let res: Anthropic.Beta.BetaMessage;
    try {
      res = await client.beta.messages.stream({
        ...params, max_tokens: tier.maxTokens,
        ...(tier.serverFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      }, { signal: ctx.signal }).finalMessage();
      const u = res.usage;
      actual = (u.input_tokens * tier.usd.input + u.output_tokens * tier.usd.output
        + (u.cache_read_input_tokens ?? 0) * tier.usd.cacheRead + (u.cache_creation_input_tokens ?? 0) * tier.usd.cacheWrite) / 1e6;
    } finally {
      await ctx.settle(worst, actual);
    }
    await ctx.record({ kind: "model", summary: `turn ${turn + 1}: ${res.stop_reason}`, detail: res.usage });

    switch (res.stop_reason as string) {
      case "end_turn": {
        const text = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").at(-1)?.text ?? "";
        let json: unknown;
        try { json = JSON.parse(text); } catch { json = undefined; }
        const parsed = spec.output.safeParse(json);
        if (parsed.success) return { ok: true, value: parsed.data };
        return { ok: false, reason: "schema" };
      }
      case "schema_enforcement_failed":            // discard the turn; one resend, then give up
        if (schemaRetries++ > 0) return { ok: false, reason: "schema" };
        continue;
      case "refusal": return { ok: false, reason: "refusal" };
      case "max_tokens": return { ok: false, reason: "truncated" };
      case "tool_use": break;
      default: throw new Error(`unhandled stop_reason ${res.stop_reason}`);
    }

    messages.push({ role: "assistant", content: res.content });
    const calls = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    const results = await Promise.all(calls.map(async (call): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
      const fail = (message: string) => ({ type: "tool_result" as const, tool_use_id: call.id, is_error: true, content: message });
      const tool = spec.tools.find((t) => t.name === call.name);
      if (!tool) return fail("unknown tool");
      const input = tool.input.safeParse(call.input);
      if (!input.success) return fail(z.prettifyError(input.error));
      try {
        const out = await tool.run(input.data, ctx);
        await ctx.record({ kind: "tool", summary: call.name });
        return { type: "tool_result", tool_use_id: call.id, content: JSON.stringify(out) };
      } catch (e) {
        await ctx.record({ kind: "error", summary: call.name, detail: String(e) });
        return fail("the tool failed");
      }
    }));
    messages.push({ role: "user", content: results });  // all results in one message
  }
  return { ok: false, reason: "turns" };
}
