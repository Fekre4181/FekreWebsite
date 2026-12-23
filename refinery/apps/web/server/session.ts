import "server-only";
import type { Claims, Sql } from "@refinery/db";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "./db";

export interface Person { id: string; email: string; role: string; about: string }
export type Role = "owner" | "admin" | "approver" | "operator" | "viewer";
export interface Viewer { claims: Claims; orgId: string; orgName: string; role: Role; can: { decide: boolean; operate: boolean; admin: boolean } }
export const DEV_COOKIE = "refinery_dev_person";

/** Choosing who to be is for local development. A production build ignores it, whatever the environment says. */
export function devPeople(): Person[] {
  return process.env.NODE_ENV === "development" && process.env.REFINERY_DEV_PEOPLE ? JSON.parse(process.env.REFINERY_DEV_PEOPLE) : [];
}
export const hasSupabase = () => Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY);
export async function supabase() {
  const jar = await cookies();
  return createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, { cookies: {
    getAll: () => jar.getAll(),
    // Pages can't set cookies; proxy.ts refreshes the session for them.
    setAll: (list) => { try { for (const { name, value, options } of list) jar.set(name, value, options); } catch {} },
  } });
}
export const claims = cache(async (): Promise<Claims | null> => {
  const people = devPeople();
  if (people.length) { const id = (await cookies()).get(DEV_COOKIE)?.value, p = people.find((x) => x.id === id); return p ? { sub: p.id, email: p.email } : null; }
  if (!hasSupabase()) return null;
  const { data } = await (await supabase()).auth.getClaims(); // checks the signature
  return data ? (data.claims as Claims) : null;
});

export const viewer = cache(async (): Promise<Viewer> => {
  const who = await claims();
  if (!who) redirect("/sign-in");
  const rows = await db().withUser(who, (sql) => sql<{ org_id: string; name: string; role: Role }[]>`select m.org_id, o.name, m.role from app.org_members m join app.orgs o on o.id = m.org_id where m.user_id = ${who.sub} order by m.created_at`);
  const wanted = (await cookies()).get("refinery_org")?.value, m = rows.find((r) => r.org_id === wanted) ?? rows[0];
  if (!m) redirect("/welcome");
  const is = (...r: Role[]) => r.includes(m.role);
  // For showing the right buttons. The database decides again on every action.
  return { claims: who, orgId: m.org_id, orgName: m.name, role: m.role, can: { decide: is("owner", "admin", "approver"), operate: is("owner", "admin", "approver", "operator"), admin: is("owner", "admin") } };
});
/** Runs as the signed-in person. Row level security limits it to their workspaces; queries still name the org. */
export async function asViewer<T>(fn: (sql: Sql, v: Viewer) => Promise<T>): Promise<T> {
  const v = await viewer();
  return db().withUser(v.claims, (sql) => fn(sql, v));
}
