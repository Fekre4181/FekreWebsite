import Anthropic from "@anthropic-ai/sdk";
import type { Tier } from "@refinery/agents";
import { z } from "zod";

export interface Copilot { client: Anthropic; tier: Tier }
const Prices = z.object({ input: z.number().positive(), output: z.number().positive(), cacheRead: z.number().nonnegative(), cacheWrite: z.number().nonnegative() });

/** The copilot is on when a model is configured. A budget needs real prices, so missing prices are an error and not a zero. */
export function copilotFromEnv(env: NodeJS.ProcessEnv): Copilot | null {
  if (!env.REFINERY_MODEL_DEEP) return null;
  const usd = Prices.safeParse(JSON.parse(env.REFINERY_MODEL_PRICES || "{}"));
  if (!usd.success) throw new Error("REFINERY_MODEL_DEEP is set, so REFINERY_MODEL_PRICES must hold its prices per million tokens. See .env.example.");
  // With no arguments the client finds ANTHROPIC_API_KEY, or a sign-in made with the ant CLI.
  return { client: new Anthropic(), tier: { model: env.REFINERY_MODEL_DEEP, effort: "medium", maxTokens: 8000, serverFallback: env.REFINERY_MODEL_FALLBACK !== "off", usd: usd.data } };
}
