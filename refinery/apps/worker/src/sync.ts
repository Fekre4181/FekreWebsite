import { type ConnectionRow, connectorFor } from "@refinery/connectors";
import { keysOf } from "@refinery/core";
import { records } from "@refinery/db";
import type { WorkerContext } from "./job";

// Companies first: a link is stored only when both ends are known.
const ORDER = ["company", "contact", "deal"];

/** Pulls what changed since last time. Returns how many records arrived. Safe to repeat. */
export async function syncConnection(ctx: WorkerContext, c: ConnectionRow): Promise<number> {
  const crm = connectorFor(c, ctx.crm);
  let seen = 0;
  for (const type of ORDER) {
    const [row] = await ctx.tx((sql) => sql<{ cursor: unknown }[]>`select sync_cursor -> ${type} as cursor from app.connections where id = ${c.id}`);
    for (let done = false, cursor: unknown = row?.cursor ?? null; !done; ) {
      const page = await crm.pull(type, cursor, ctx.signal); // no transaction is open during a CRM call
      cursor = page.cursor; done = page.done; seen += page.records.length;
      await ctx.tx(async (sql) => {
        await records.savePage(sql, ctx.orgId, c.id, page, keysOf);
        // The cursor moves with the records it covers, or not at all.
        await sql`update app.connections set sync_cursor = sync_cursor || ${sql.json({ [type]: cursor } as never)} where id = ${c.id}`;
      });
    }
  }
  return seen;
}
export const activeConnections = (ctx: WorkerContext) =>
  ctx.tx((sql) => sql<ConnectionRow[]>`select id, provider, external_account_id from app.connections where status = 'active' order by created_at`);
