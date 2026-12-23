import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";
// The tests start the same thing a person starts, with its own throwaway data.
const port = 3107;
export default defineConfig({
  testDir: "e2e", workers: 1, timeout: 45_000, reporter: "list", forbidOnly: Boolean(process.env.CI),
  use: { baseURL: `http://127.0.0.1:${port}`, viewport: { width: 1440, height: 900 } },
  webServer: { command: "pnpm dev --reset", url: `http://127.0.0.1:${port}/sign-in`, timeout: 90_000, gracefulShutdown: { signal: "SIGINT", timeout: 10_000 },
    env: { PORT: String(port), REFINERY_DATA: join(tmpdir(), "refinery-e2e"), REFINERY_MODEL_DEEP: "" } },
});
