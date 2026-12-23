import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["{apps,packages,security}/**/*.test.ts"], globalSetup: ["packages/testkit/src/global.ts"], testTimeout: 20_000, hookTimeout: 60_000 } });
