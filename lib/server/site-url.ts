import "server-only";

import { headers } from "next/headers";

/** The address people reach this website by, without a slash at its end. */
export async function siteUrl(): Promise<string> {
  const set = process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (set) return set.replace(/\/$/, "");
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? ""}`;
}
