// Vitest global setup: one throwaway server, one migrated template database.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrateLocal } from "@refinery/db";
import { startPostgres } from "./postgres";

export default async function setup() {
  const parent = await mkdtemp(join(tmpdir(), "refinery-test-"));
  if (process.getuid?.() === 0) await (await import("node:fs/promises")).chmod(parent, 0o777);
  const pg = await startPostgres(join(parent, "pg"));
  await migrateLocal(pg.url, fileURLToPath(new URL("../../../supabase", import.meta.url)));
  process.env.REFINERY_TEST_PG = pg.url;
  return async () => { await pg.stop(); await rm(parent, { recursive: true, force: true }); };
}
