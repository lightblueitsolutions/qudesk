import { defineConfig } from "vitest/config";

// The backup, restore and release tests: they need Docker, gpg and the local Supabase stack.
export default defineConfig({
  test: { include: ["tests/backup/**/*.test.ts"], environment: "node", testTimeout: 240_000, hookTimeout: 60_000 },
});
