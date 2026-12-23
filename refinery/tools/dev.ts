// pnpm dev: a database, a simulated CRM with a demo workspace, the worker and the web app, on this machine.
// pnpm dev --reset: throw the local data away and start again.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { seedFakeCrm } from "@refinery/connectors";
import { migrateLocal, openDb } from "@refinery/db";
import { freePort, startPostgres } from "@refinery/testkit";
import { copilotFromEnv, createWorker } from "@refinery/worker";
import postgres from "postgres";
import { ACCOUNT, PEOPLE, seedDemo } from "./demo";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), data = process.env.REFINERY_DATA ?? join(root, ".data");
const say = (m: string) => console.log(`\x1b[2mrefinery\x1b[0m ${m}`);
if (existsSync(join(root, ".env"))) process.loadEnvFile(join(root, ".env"));
if (process.argv.includes("--reset")) { await rm(data, { recursive: true, force: true }); say("local data removed"); }
await mkdir(data, { recursive: true });

const busy = (port: number) => new Promise<boolean>((r) => { const s = connect(port, "127.0.0.1").once("connect", () => { s.destroy(); r(true); }).once("error", () => r(false)); });
const wanted = Number(process.env.PORT ?? 3000), port = (await busy(wanted)) ? await freePort() : wanted;

say("starting the database");
const pg = await startPostgres(join(data, "pg"), { port: (await busy(54329)) ? await freePort() : 54329, keep: true });
const urls = await migrateLocal(pg.url, join(root, "supabase"));
const admin = postgres(urls.admin, { max: 2, onnotice: () => {} });
await seedFakeCrm(admin, ACCOUNT);
const db = openDb(urls.worker), crm = postgres(urls.worker, { max: 4, prepare: false, onnotice: () => {} }), copilot = copilotFromEnv(process.env);
const worker = createWorker({ db, crm: { fake: crm }, copilot, now: () => new Date(), verifyDelaySeconds: 5 }, { log: (l) => { if ("error" in l || process.env.REFINERY_LOG) console.log(JSON.stringify(l)); } });
say("checking the demo workspace");
await seedDemo(admin, worker);
await admin.end();

const web = spawn(process.execPath, [join(root, "apps/web/node_modules/next/dist/bin/next"), "dev", "-H", "127.0.0.1", "-p", String(port)], {
  cwd: join(root, "apps/web"), stdio: "inherit",
  env: { ...process.env, WEB_DATABASE_URL: urls.web, REFINERY_DEV_PEOPLE: JSON.stringify(PEOPLE), REFINERY_CHAT: copilot ? "model" : "fixed", NEXT_TELEMETRY_DISABLED: "1" },
});
say(`open http://127.0.0.1:${port}  (chat: ${copilot ? "model connected" : "fixed requests; see README to connect a model"})`);

let closing = false;
const close = async (code = 0) => {
  if (closing) return; closing = true;
  worker.stop(); web.kill();
  await working; await Promise.allSettled([db.close(), crm.end({ timeout: 2 })]);
  await pg.stop(); process.exit(code);
};
const working = worker.start();
web.once("exit", (code) => close(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => close());
