import "server-only";

import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";

/** Job routes accept only `Authorization: Bearer <CRON_SECRET>`. */
export function isJobRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || secret.length < 32 || given.length !== secret.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(secret));
}

/**
 * Asks a job route to run now (fire and forget), so a new user can sign in within
 * seconds instead of waiting for the next scheduled run. The request carries only the
 * cron secret; the service key stays inside the job (instructions §9).
 */
export function kickJob(path: string): void {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null);
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) return;
  const headers: Record<string, string> = { authorization: `Bearer ${secret}` };
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;
  const send = () => fetch(new URL(path, base), { method: "POST", headers, cache: "no-store" }).then(() => undefined, () => undefined);
  // after() keeps the request alive until the kick is sent; a bare fetch could be cut off
  // when a serverless function returns (D-0135). Outside a request, send it directly.
  try {
    after(send);
  } catch {
    void send();
  }
}

let lastOutboxKick = 0;
const kickStamp = () => Date.now();

/**
 * Asks the sender to run after a write that may have queued an automatic message, at
 * most once every 3 seconds per server instance; the minute schedule catches the rest.
 */
export function kickOutbox(): void {
  const now = kickStamp();
  if (now - lastOutboxKick < 3000) return;
  lastOutboxKick = now;
  kickJob("/api/jobs/outbox");
}
