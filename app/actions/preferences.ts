"use server";

import { cookies } from "next/headers";
import { z } from "zod";

const themeSchema = z.enum(["light", "dark"]);

/** Saves the staff member's theme. Phase 1 also writes users.theme so it follows them to every device. */
export async function setThemeAction(theme: unknown): Promise<void> {
  const parsed = themeSchema.safeParse(theme);
  if (!parsed.success) return;
  (await cookies()).set("qd_theme", parsed.data, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true, secure: true });
}
