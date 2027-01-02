/** Asking the sender to run: not more than once in 3 seconds, but at once for somebody who waits for a code. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (f: () => unknown) => void f() }));
import { kickOutbox } from "./auth";

const asked = vi.fn(async () => new Response());
beforeEach(() => { vi.stubEnv("CRON_SECRET", "s"); vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.test"); vi.stubGlobal("fetch", asked); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("a code does not wait for the next minute because another message was asked for a moment ago", () => {
  kickOutbox();
  kickOutbox();
  expect(asked).toHaveBeenCalledTimes(1);
  kickOutbox(true);
  expect(asked).toHaveBeenCalledTimes(2);
});
