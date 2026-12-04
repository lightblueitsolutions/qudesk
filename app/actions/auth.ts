"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

/** Sign out (07 §3.4): a POST server action, no confirmation, session cleared on the server. */
export async function signOutAction(): Promise<void> {
  const jar = await cookies();
  for (const c of jar.getAll()) if (c.name.startsWith("sb-")) jar.delete(c.name);
  redirect("/sign-in");
}
