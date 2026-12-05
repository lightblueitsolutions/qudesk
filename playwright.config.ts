import { defineConfig, devices } from "@playwright/test";
import { E2E } from "./tests/e2e/env";

/**
 * End-to-end tests against the local Supabase stack (`supabase start`) and a production
 * build of the app on port 3100. The "End-to-end tests" CI job starts both; locally,
 * start them yourself (see docs/progress.md, Phase 10).
 */
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [["list"]],
  use: {
    baseURL: E2E.appUrl.replace("127.0.0.1", "localhost"),
    viewport: { width: 1366, height: 768 },
    trace: "off",
    screenshot: "only-on-failure",
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 } } }],
});
