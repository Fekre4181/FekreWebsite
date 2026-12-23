import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { asViewer, claims } from "@/server/session";

/** The conversation, plus how the things its cards point at stand right now. */
export async function GET(request: NextRequest) {
  if (!(await claims())) return NextResponse.json({ messages: [] }, { status: 401 });
  const asked = z.uuid().safeParse(request.nextUrl.searchParams.get("c")), latest = request.nextUrl.searchParams.get("c") === "latest";
  return NextResponse.json(await asViewer(async (sql, v) => {
    const [c] = await sql<{ id: string }[]>`select id from app.conversations where org_id = ${v.orgId} and user_id = ${v.claims.sub} and ${asked.success ? sql`id = ${asked.data}` : latest ? sql`created_at > now() - interval '12 hours'` : sql`false`} order by created_at desc limit 1`;
    if (!c) return { id: null, messages: [], waiting: [], runs: {} };
    const messages = await sql<{ id: number; role: string; blocks: { type: string; proposalIds?: string[]; proposalId?: string; runId?: string }[] }[]>`select id, role, blocks from (select * from app.messages where conversation_id = ${c.id} order by id desc limit 100) m order by id`;
    const blocks = messages.flatMap((m) => m.blocks), ids = [...new Set(blocks.flatMap((b) => b.proposalIds ?? (b.proposalId ? [b.proposalId] : [])))], runIds = blocks.flatMap((b) => (b.runId ? [b.runId] : []));
    const waiting = ids.length ? (await sql<{ id: string }[]>`select id from app.proposals where id = any(${ids}) and status = 'pending'`).map((r) => r.id) : [];
    const runs = runIds.length ? Object.fromEntries((await sql<{ id: string; status: string }[]>`select id, status from app.swarm_runs where id = any(${runIds})`).map((r) => [r.id, r.status])) : {};
    return { id: c.id, messages: [...messages], waiting, runs };
  }), { headers: { "Cache-Control": "no-store" } });
}
