import { answerCommand, askCopilot } from "@refinery/agents";
import { Block } from "@refinery/contracts";
import { z } from "zod";
import { job } from "../../job";
import { workspace } from "../../workspace";

type Message = { id: number; role: "user" | "assistant"; blocks: Block[] };
// What an earlier card said is left out, so that the model looks the number up again.
const words = (m: Message) => m.blocks.map((b) => (b.type === "text" ? b.markdown : b.type === "problem" ? b.title : `[${b.type} card]`)).join("\n");

export default job({
  kind: "chat.turn", payload: z.object({ conversation_id: z.uuid(), message_id: z.number().int() }),
  async handle({ conversation_id, message_id }, ctx) {
    const messages = await ctx.tx((sql) => sql<Message[]>`select id, role, blocks from app.messages where conversation_id = ${conversation_id} order by id desc limit 30`);
    messages.reverse();
    const at = messages.findIndex((m) => m.id === message_id), asked = messages[at];
    if (!asked || messages.slice(at + 1).some((m) => m.role === "assistant")) return; // already answered
    let blocks: Block[];
    try {
      const w = workspace(ctx);
      if (!ctx.copilot) blocks = await answerCommand(w, words(asked));
      else {
        // The API wants the first turn to be the person's, and turns to alternate; it joins two in a row by itself.
        const before = messages.slice(0, at), first = before.findIndex((m) => m.role === "user");
        blocks = await askCopilot(ctx.copilot.client, ctx.copilot.tier, w, words(asked), first < 0 ? [] : before.slice(first).map((m) => ({ role: m.role, text: words(m) })), {
          orgId: ctx.orgId, runId: null, signal: ctx.signal,
          reserve: async (usd) => (await ctx.tx((sql) => sql<{ ok: boolean }[]>`select private.reserve_chat(${usd}) as ok`))[0]!.ok,
          settle: async (reserved, actual) => { await ctx.tx((sql) => sql`select private.settle_chat(${reserved}, ${actual})`); },
          record: async () => {},
        });
      }
    } catch (e) {
      if (ctx.attempt < 2) throw e; // one more try, then say so instead of leaving the person waiting
      blocks = [{ type: "problem", title: "I couldn't answer that just now", next: "The model or the database did not respond. Try again in a minute." }];
    }
    await ctx.tx((sql) => sql`insert into app.messages (org_id, conversation_id, role, blocks) values (${ctx.orgId}, ${conversation_id}, 'assistant', ${sql.json(Block.array().parse(blocks) as never)})`);
  },
});
