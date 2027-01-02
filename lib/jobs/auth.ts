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
 * The address the app calls itself on. In production, the production domain: the
 * per-deployment URL (VERCEL_URL) sits behind Vercel's deployment protection, which answered
 * the kick with 401 before the job ran (D-0136).
 */
export function jobBaseUrl(): string | null {
  const prod = process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : undefined;
  const host = prod ?? process.env.VERCEL_URL;
  return (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL) ?? (host ? `https://${host}` : null);
}

/**
 * Asks a job route to run now (fire and forget), so a new user can sign in within
 * seconds instead of waiting for the next scheduled run. The request carries only the
 * cron secret; the service key stays inside the job (instructions §9). The every-minute job
 * catches anything a kick misses.
 */
export function kickJob(path: string): void {
  const base = jobBaseUrl();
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
 * waiting: somebody has the page open for a one-time code, so it is asked in any case.
 */
export function kickOutbox(waiting = false): void {
  const now = kickStamp();
  if (!waiting && now - lastOutboxKick < 3000) return;
  lastOutboxKick = now;
  kickJob("/api/jobs/outbox");
}
