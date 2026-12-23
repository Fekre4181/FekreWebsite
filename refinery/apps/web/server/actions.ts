"use server";
import { randomUUID } from "node:crypto";
import { type Block, refusal, Value } from "@refinery/contracts";
import { metrics } from "@refinery/core";
import type { Sql } from "@refinery/db";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "./db";
import { asViewer, claims, DEV_COOKIE, devPeople, supabase, type Viewer } from "./session";

export type Result = { ok: true; id?: string; message?: string } | { ok: false; message: string };
/** Every action runs as the signed-in person. What the database refuses comes back in words, and anything else is not leaked. */
async function act(fn: (sql: Sql, v: Viewer) => Promise<{ id?: string; message?: string } | void>): Promise<Result> {
  try {
    const out = await asViewer(fn);
    revalidatePath("/", "layout");
    return { ok: true, ...out };
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e; // a redirect
    const no = refusal(e), code = (e as { code?: string }).code;
    if (no) return { ok: false, message: no.message };
    if (code === "42501") return { ok: false, message: "Your role can't do that. An owner or admin can change roles in Settings." };
    if (code === "23505") return { ok: false, message: "That was already done." };
    if (e instanceof Refused) return { ok: false, message: e.message };
    console.error(e);
    return { ok: false, message: "That didn't reach the database, so nothing changed. Try again." };
  }
}
class Refused extends Error {}
const Seen = z.array(z.object({ id: z.uuid(), hash: z.string().length(64) })).min(1).max(500);

/** Approves exactly the versions the person saw. If one of them moved on, none are approved. */
export async function approve(seen: z.infer<typeof Seen>): Promise<Result> {
  const list = Seen.parse(seen);
  return act(async (sql, v) => {
    // Trigger errors stop the whole statement, so a batch is all or nothing.
    await sql`insert into app.approvals (org_id, proposal_id, kind, decision, user_id, patch_hash) select ${v.orgId}, x.id, 'human', 'approve', ${v.claims.sub}, x.hash from jsonb_to_recordset(${sql.json(list)}) as x(id uuid, hash text) order by x.id`;
  });
}
export async function reject(id: string, hash: string, reason: string): Promise<Result> {
  const p = z.object({ id: z.uuid(), hash: z.string(), reason: z.string().trim().max(300) }).parse({ id, hash, reason });
  return act(async (sql, v) => { await sql`insert into app.approvals (org_id, proposal_id, kind, decision, user_id, patch_hash, reason) values (${v.orgId}, ${p.id}, 'human', 'reject', ${v.claims.sub}, ${p.hash}, ${p.reason || null})`; });
}
/** An edit makes a new proposal that replaces the old one, and it still has to be approved. */
export async function edit(id: string, hash: string, after: Record<string, Value>): Promise<Result> {
  const p = z.object({ id: z.uuid(), hash: z.string(), after: z.record(z.string(), Value) }).parse({ id, hash, after });
  return act(async (sql, v) => {
    const next = randomUUID(), [old] = await sql<{ after: object; op: string }[]>`select after, op from app.proposals where id = ${p.id} and patch_hash = ${p.hash}`;
    if (!old) throw new Refused("This proposal has changed. Reload to see the current version.");
    if (old.op !== "update_fields" || Object.keys(p.after).sort().join() !== Object.keys(old.after).sort().join()) throw new Refused("Only the proposed values can be edited.");
    await sql`insert into app.proposals (id, org_id, connection_id, object_type, external_id, op, target, before, after, confidence, risk, risk_reasons, reversibility, rationale, evidence, edited_by, supersedes)
      select ${next}, org_id, connection_id, object_type, external_id, op, target, before, ${sql.json(p.after)}, confidence, risk, risk_reasons, reversibility, rationale, evidence, ${v.claims.sub}, id from app.proposals where id = ${p.id}`;
    return { id: next };
  });
}
export async function release(ids: string[]): Promise<Result> {
  const list = z.array(z.uuid()).min(1).max(500).parse(ids);
  return act(async (sql, v) => {
    const [off] = await sql`select 1 from app.proposals p join app.connections c on c.id = p.connection_id where p.id = any(${list}) and not c.write_enabled limit 1`;
    if (off) throw new Refused("Writing to this CRM is turned off. An admin can turn it on in Settings.");
    await sql`insert into app.releases (org_id, proposal_id, requested_by) select ${v.orgId}, x, ${v.claims.sub} from unnest(${list}::uuid[]) x on conflict do nothing`;
  });
}
export async function undo(changeId: string, reason: string): Promise<Result> {
  const p = z.object({ id: z.uuid(), reason: z.string().trim().min(1, "Say why, so the history makes sense later.").max(300) }).safeParse({ id: changeId, reason });
  if (!p.success) return { ok: false, message: p.error.issues[0]!.message };
  return act(async (sql, v) => { await sql`insert into app.rollback_requests (org_id, change_id, requested_by, reason) values (${v.orgId}, ${p.data.id}, ${v.claims.sub}, ${p.data.reason})`; });
}
export async function createGoal(input: { title: string; metric: string; target: number; start: boolean }): Promise<Result> {
  const p = z.object({ title: z.string().trim().min(1).max(200), metric: z.enum(metrics.map((m) => m.id) as [string]), target: z.number().min(1).max(100), start: z.boolean() }).safeParse(input);
  if (!p.success) return { ok: false, message: "Give the goal a name and a target from 1 to 100." };
  return act(async (sql, v) => {
    const id = randomUUID(), run = randomUUID();
    await sql`insert into app.goals (id, org_id, title, metric, target, owner_id) values (${id}, ${v.orgId}, ${p.data.title}, ${p.data.metric}, ${p.data.target}, ${v.claims.sub})`;
    if (!p.data.start) return { id };
    await sql`insert into app.swarm_runs (id, org_id, goal_id, trigger, requested_by, budget_usd) values (${run}, ${v.orgId}, ${id}, 'manual', ${v.claims.sub}, 1)`;
    return { id: run };
  });
}
export async function startRun(goalId: string | null): Promise<Result> {
  const goal = z.uuid().nullable().parse(goalId), id = randomUUID();
  return act(async (sql, v) => {
    const [busy] = await sql`select 1 from app.swarm_runs where org_id = ${v.orgId} and goal_id is not distinct from ${goal} and finished_at is null`;
    if (busy) throw new Refused("A run for this is already under way.");
    await sql`insert into app.swarm_runs (id, org_id, goal_id, trigger, requested_by, budget_usd) values (${id}, ${v.orgId}, ${goal}, 'manual', ${v.claims.sub}, 1)`;
    return { id };
  });
}
export async function setGoalStatus(id: string, status: "active" | "paused" | "archived"): Promise<Result> {
  const p = z.object({ id: z.uuid(), status: z.enum(["active", "paused", "archived"]) }).parse({ id, status });
  return act(async (sql) => { await changed(sql`update app.goals set status = ${p.status} where id = ${p.id} returning 1`); });
}
const Change = z.discriminatedUnion("key", [z.object({ key: z.literal("kill_switch"), value: z.boolean() }), z.object({ key: z.literal("two_person_rule"), value: z.boolean() }), z.object({ key: z.literal("autonomy_ceiling"), value: z.number().int().min(0).max(3) })]);
export async function setSetting(change: z.infer<typeof Change>): Promise<Result> {
  const c = Change.parse(change);
  return act(async (sql, v) => { await changed(sql`update app.org_settings set ${sql({ [c.key]: c.value })} where org_id = ${v.orgId} returning 1`); });
}
export async function setWrites(connectionId: string, on: boolean): Promise<Result> {
  const p = z.object({ id: z.uuid(), on: z.boolean() }).parse({ id: connectionId, on });
  return act(async (sql) => { await changed(sql`update app.connections set write_enabled = ${p.on} where id = ${p.id} returning 1`); });
}
/** Row level security hides rows a person may not update, so "nothing updated" means "not allowed". */
async function changed(q: Promise<readonly unknown[]>) { if (!(await q).length) throw new Refused("Your role can't change this. Ask an owner or admin."); }

export async function resolveIncident(id: string): Promise<Result> {
  const i = z.uuid().parse(id);
  return act(async (sql, v) => { await changed(sql`update app.incidents set status = 'resolved', resolved_at = now(), acknowledged_by = ${v.claims.sub} where id = ${i} returning 1`); });
}
export async function sendMessage(conversationId: string | null, text: string): Promise<Result> {
  const p = z.object({ c: z.uuid().nullable(), text: z.string().trim().min(1).max(4000) }).safeParse({ c: conversationId, text });
  if (!p.success) return { ok: false, message: "Write a message of up to 4,000 characters." };
  try {
    return await asViewer(async (sql, v) => {
      const id = p.data.c ?? randomUUID(), blocks: Block[] = [{ type: "text", markdown: p.data.text }];
      if (!p.data.c) await sql`insert into app.conversations (id, org_id, user_id, title) values (${id}, ${v.orgId}, ${v.claims.sub}, ${p.data.text.slice(0, 80)})`;
      await sql`insert into app.messages (org_id, conversation_id, role, blocks) values (${v.orgId}, ${id}, 'user', ${sql.json(blocks as never)})`;
      return { ok: true as const, id };
    });
  } catch (e) { console.error(e); return { ok: false, message: "Your message was not sent. Try again." }; }
}

export async function signInAsPerson(form: FormData) {
  const p = devPeople().find((x) => x.id === form.get("id"));
  if (p) (await cookies()).set(DEV_COOKIE, p.id, { httpOnly: true, sameSite: "lax", path: "/" });
  redirect("/");
}
export async function signInWithGoogle() {
  const { data, error } = await (await supabase()).auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${process.env.REFINERY_URL}/auth/callback` } });
  redirect(error ? "/sign-in?problem=google" : data.url);
}
export async function signInWithEmail(form: FormData) {
  const email = z.email().safeParse(String(form.get("email") ?? "").trim());
  if (!email.success) redirect("/sign-in?problem=email");
  await (await supabase()).auth.signInWithOtp({ email: email.data, options: { emailRedirectTo: `${process.env.REFINERY_URL}/auth/callback` } });
  redirect("/sign-in?sent=1"); // the same answer whether or not the address is known
}
export async function signOut() {
  if (devPeople().length) (await cookies()).delete(DEV_COOKIE); else await (await supabase()).auth.signOut();
  redirect("/sign-in");
}
export async function createOrg(form: FormData) {
  const who = await claims(), name = z.string().trim().min(1).max(120).safeParse(form.get("name"));
  if (!who) redirect("/sign-in");
  if (!name.success) redirect("/welcome?problem=name");
  const id = randomUUID(), base = name.data.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "workspace";
  await db().withUser(who, async (sql) => { await sql`insert into app.orgs (id, name, slug, created_by) values (${id}, ${name.data}, ${`${base}-${id.slice(0, 6)}`}, ${who.sub})`; });
  redirect("/");
}
