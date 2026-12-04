import { defineConfig } from "vitest/config";

// Database tests: run against plain Postgres with supabase/tests/shim.sql standing in for
// the Supabase roles and auth functions. DATABASE_URL points at a server where the test
// user may create databases; globalSetup builds a fresh database from the migrations.
export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  test: {
    include: ["supabase/tests/**/*.test.ts"],
    environment: "node",
    globalSetup: ["supabase/tests/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
