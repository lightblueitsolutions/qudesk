import "server-only";

import { redirect } from "next/navigation";
import { loadShell } from "./shell";

/** The product admin (tier 0) context; anyone else is sent to their own start page. */
export async function requireProductAdmin() {
  const shell = await loadShell();
  if (shell.kind !== "product_admin") redirect("/");
  return shell;
}
