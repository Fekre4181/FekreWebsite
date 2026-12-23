import { openDb } from "@refinery/db";
import postgres from "postgres";
import { copilotFromEnv, createWorker } from "./index";

const url = process.env.WORKER_DATABASE_URL;
if (!url) { console.error("WORKER_DATABASE_URL is not set. For local use, run `pnpm dev`."); process.exit(1); }
const db = openDb(url), crm = postgres(url, { max: 4, prepare: false, onnotice: () => {} }), copilot = copilotFromEnv(process.env);
const worker = createWorker({ db, crm: { fake: crm }, copilot, now: () => new Date(), verifyDelaySeconds: Number(process.env.REFINERY_VERIFY_DELAY_SECONDS ?? 60) }, { log: (l) => console.log(JSON.stringify(l)) });
for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, () => worker.stop());
console.log(JSON.stringify({ worker: "ready", chat: copilot ? "model" : "fixed requests" }));
await worker.start();
await Promise.all([db.close(), crm.end({ timeout: 5 })]);
