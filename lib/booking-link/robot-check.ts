/**
 * The robot check on the public booking link (Cloudflare Turnstile, 03 §4). It needs two keys
 * of its own. Without both, the link takes no bookings (D-0256). Cloudflare also publishes
 * test keys that let everyone through; they work in CI and on a local build, never on Vercel.
 */
export interface RobotCheck { siteKey: string; secret: string }

const TEST_KEY = /^[123]x0{10,}[A-F]{2}$/i;

export function robotCheck(env: { NEXT_PUBLIC_TURNSTILE_SITE_KEY?: string; TURNSTILE_SECRET_KEY?: string; VERCEL_ENV?: string }): RobotCheck | null {
  const siteKey = env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  if (!siteKey || !secret) return null;
  if (env.VERCEL_ENV && (TEST_KEY.test(siteKey) || TEST_KEY.test(secret))) return null;
  return { siteKey, secret };
}

/** The check as this server is set up. Each name is written out, because Next.js replaces it at build time. */
export const currentRobotCheck = () => robotCheck({
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
  TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY,
  VERCEL_ENV: process.env.VERCEL_ENV,
});
