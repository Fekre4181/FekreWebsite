import { z } from "zod";
import { job, soon } from "../../job";
import { activeConnections, syncConnection } from "../../sync";
export default job({
  kind: "crm.sync", payload: z.object({ connection_id: z.uuid().optional() }),
  async handle({ connection_id }, ctx) {
    for (const c of await activeConnections(ctx)) if (!connection_id || c.id === connection_id) await syncConnection(ctx, c);
    await ctx.tx((sql) => soon(sql, ctx.orgId, "run.measure"));
  },
});
