import { randomUUID } from "node:crypto";
import { installFakeCrm } from "@refinery/connectors/fake/seed.ts";
import { type Claims, type Db, openDb } from "@refinery/db";
import postgres from "postgres";
export * from "./postgres";

export interface World {
  admin: postgres.Sql; db: Db; web: Db; crm: postgres.Sql; workerUrl: string; orgId: string; connectionId: string; account: string;
  owner: Claims; operator: Claims; close(): Promise<void>;
}

/** An empty workspace in its own database: an owner, an operator, and a simulated CRM with writes on. */
export async function world(opts: { writes?: boolean; autonomy?: number } = {}): Promise<World> {
  const base = new URL(process.env.REFINERY_TEST_PG!), name = `t_${randomUUID().replaceAll("-", "")}`;
  const root = postgres(base.href, { max: 1 });
  await root.unsafe(`create database ${name} template postgres`);
  await root.end();
  base.pathname = `/${name}`;
  const as = (user: string) => { const u = new URL(base); u.username = user; return u.href; };
  const admin = postgres(base.href, { max: 2, onnotice: () => {} });
  await installFakeCrm(admin);
  const [orgId, connectionId, owner, operator] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await admin`insert into auth.users (id, email, email_confirmed_at) values (${owner}, 'owner@demo.example', now()), (${operator}, 'operator@demo.example', now())`;
  await admin`insert into app.orgs (id, name, slug, created_by) values (${orgId}, 'Test', 'test', ${owner})`;
  await admin`insert into app.org_members (org_id, user_id, role) values (${orgId}, ${operator}, 'operator')`;
  await admin`update app.org_settings set autonomy_ceiling = ${opts.autonomy ?? 1} where org_id = ${orgId}`;
  await admin`insert into app.connections (id, org_id, provider, display_name, external_account_id, write_enabled) values (${connectionId}, ${orgId}, 'fake', 'Simulated CRM', 'acct', ${opts.writes ?? true})`;
  const [db, web, crm] = [openDb(as("refinery_worker"), 4), openDb(as("refinery_web"), 2), postgres(as("refinery_worker"), { max: 4, prepare: false })];
  return { admin, db, web, crm, workerUrl: as("refinery_worker"), orgId, connectionId, account: "acct", owner: { sub: owner }, operator: { sub: operator },
    async close() { await Promise.all([db.close(), web.close(), crm.end(), admin.end()]); } };
}

/** Puts records straight into the simulated CRM, as a person or an import would. */
export async function put(w: World, type: string, id: string, props: Record<string, unknown>, links: Record<string, string> = {}) {
  await w.admin`insert into fake_crm.records (account, object_type, external_id, props) values (${w.account}, ${type}, ${id}, ${w.admin.json(props as never)})
    on conflict (account, object_type, external_id) do update set props = fake_crm.records.props || excluded.props, updated_at = clock_timestamp(), updated_by = 'person'`;
  for (const [to, toId] of Object.entries(links))
    await w.admin`insert into fake_crm.links values (${w.account}, ${type}, ${id}, ${to}, ${toId}) on conflict do nothing`;
}
export const inCrm = async (w: World, type: string, id: string) =>
  (await w.admin<{ props: Record<string, unknown>; deleted: boolean }[]>`select props, deleted from fake_crm.records where object_type = ${type} and external_id = ${id}`)[0];
