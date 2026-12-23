import { readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import type { Block } from "@refinery/contracts";
import { z } from "zod";
import { type AgentContext, runAgent, type Tier } from "../loop/index";
import { copilotTools, type Workspace } from "./tools";

const system = readFileSync(new URL("./prompt.md", import.meta.url), "utf8");
const Answer = z.object({ say: z.string().describe("What you say to the person. Plain text."), show: z.array(z.string()).describe("Names of the cards to show, in order. Empty if none help.") });
const FAILED: Record<string, [string, string]> = {
  budget: ["Chat has reached its budget, or agents are stopped", "An admin can change either in Settings."],
  refusal: ["I can't help with that request", "Try asking about your CRM data in another way."],
  turns: ["That took more steps than I'm allowed", "Try a narrower question."],
};

export async function askCopilot(client: Anthropic, tier: Tier, w: Workspace, question: string, history: { role: "user" | "assistant"; text: string }[], ctx: AgentContext): Promise<Block[]> {
  const cards: Record<string, Block> = {};
  const out = await runAgent(client, { system, tier, tools: copilotTools(w, cards), output: Answer, maxTurns: 12, task: question, history: history.map((h) => ({ role: h.role, content: h.text })) }, ctx);
  if (!out.ok) { const [title, next] = FAILED[out.reason] ?? ["I couldn't finish that answer", "Ask again, or open Review and Goals directly."]; return [{ type: "problem", title, next }]; }
  // A card the tools did not make cannot be shown, whatever the model wrote.
  return [{ type: "text", markdown: out.value.say }, ...[...new Set(out.value.show)].flatMap((k) => (Object.hasOwn(cards, k) ? [cards[k]!] : []))];
}
