import "server-only";
import { type Db, openDb } from "@refinery/db";

// Kept across hot reloads in development, or every edit would leak a pool.
const g = globalThis as { refineryDb?: Db };
export function db(): Db {
  if (!process.env.WEB_DATABASE_URL) throw new Error("WEB_DATABASE_URL is not set. For local use, run `pnpm dev` in the refinery folder.");
  return (g.refineryDb ??= openDb(process.env.WEB_DATABASE_URL, 10));
}
