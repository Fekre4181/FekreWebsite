// For local databases only. A hosted Supabase project is migrated with `supabase db push`.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";

export interface LocalUrls { admin: string; web: string; worker: string }

export async function migrateLocal(adminUrl: string, supabaseDir: string): Promise<LocalUrls> {
  const sql = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(await readFile(join(supabaseDir, "compat/00_auth_shim.sql"), "utf8"));
    await sql`create table if not exists public.local_migrations (name text primary key, applied_at timestamptz not null default now())`;
    const done = new Set((await sql<{ name: string }[]>`select name from public.local_migrations`).map((r) => r.name));
    for (const name of (await readdir(join(supabaseDir, "migrations"))).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(name)) continue;
      const text = await readFile(join(supabaseDir, "migrations", name), "utf8");
      await sql.begin(async (tx) => {
        await tx.unsafe(text);
        await tx`insert into public.local_migrations (name) values (${name})`;
      });
    }
    // Local passwords, for a database that listens on this machine only.
    await sql.unsafe(`do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'refinery_web') then create role refinery_web login password 'local' noinherit; end if;
      if not exists (select 1 from pg_roles where rolname = 'refinery_worker') then create role refinery_worker login password 'local' noinherit; end if;
    end $$; grant authenticated to refinery_web; grant refinery_backend to refinery_worker;`);
  } finally {
    await sql.end();
  }
  const as = (user: string) => { const u = new URL(adminUrl); u.username = user; u.password = "local"; return u.href; };
  return { admin: adminUrl, web: as("refinery_web"), worker: as("refinery_worker") };
}
