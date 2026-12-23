import postgres from "postgres";

export type Sql = postgres.TransactionSql;
export interface Claims { sub: string; email?: string }

export interface Db {
  /** Acts as a signed-in person. The claims must come from a verified token: row level security trusts them. */
  withUser<T>(claims: Claims, fn: (sql: Sql) => Promise<T>): Promise<T>;
  /** Acts as the worker, for one org. */
  withOrg<T>(orgId: string, fn: (sql: Sql) => Promise<T>): Promise<T>;
  /** Acts as the worker, for the few functions that span orgs: claim_jobs, extend_job, finish_job, fail_job, tick. */
  withQueue<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// Counts, amounts and ids here are far below 2^53, so numbers are safe.
const number = (oid: number) => ({ to: oid, from: [oid], serialize: String, parse: Number });

export function openDb(url: string, max = 10): Db {
  // prepare: false, because Supabase's transaction pooler does not keep prepared statements.
  const pool = postgres(url, { max, prepare: false, onnotice: () => {}, types: { int8: number(20), numeric: number(1700) } });
  // Every setting is local to the transaction, so a pooled connection never carries an identity to the next caller.
  const as = <T>(role: "authenticated" | "refinery_backend", key: string, value: string, fn: (sql: Sql) => Promise<T>) =>
    pool.begin(async (sql) => {
      await sql`select set_config('role', ${role}, true), set_config(${key}, ${value}, true)`;
      return fn(sql);
    }) as Promise<T>;
  return {
    withUser: (claims, fn) => as("authenticated", "request.jwt.claims", JSON.stringify(claims), fn),
    withOrg: (orgId, fn) => as("refinery_backend", "app.org_id", orgId, fn),
    withQueue: (fn) => as("refinery_backend", "app.org_id", "", fn),
    close: () => pool.end({ timeout: 5 }),
  };
}
