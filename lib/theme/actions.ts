"use server";

import { cookies } from "next/headers";
import { z } from "zod";
import { rpc } from "@/lib/server/rpc";
import { hasSupabase } from "@/lib/supabase/env";

const themeSchema = z.enum(["light", "dark"]);

/** Saves the staff member's theme on this device and in users.theme, so it follows them to every device. */
export async function setThemeAction(theme: unknown): Promise<void> {
  const parsed = themeSchema.safeParse(theme);
  if (!parsed.success) return;
  (await cookies()).set("qd_theme", parsed.data, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true, secure: true });
  if (hasSupabase()) await rpc("set_my_preferences", { p: { theme: parsed.data } });
}
