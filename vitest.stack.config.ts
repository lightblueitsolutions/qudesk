import { defineConfig } from "vitest/config";

// The company-wall, rights and sign-in tests once more, on a real local Supabase stack with its own
// roles, sign-in tables and storage (D-0268). The other database tests use the stand-in of shim.sql.
// It wants a fresh stack: `supabase db reset` before a second run.
const again = ["isolation", "exposure", "policy-helpers", "policy-merge", "audit", "users-roles", "auth"];
export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  test: {
    include: ["tests/stack/**/*.test.ts", ...again.map((f) => `supabase/tests/${f}.test.ts`)],
    environment: "node",
    globalSetup: ["supabase/tests/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
