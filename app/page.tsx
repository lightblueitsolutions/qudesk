import { redirect } from "next/navigation";
import { loadShell } from "@/lib/context/shell";

/**
 * Landing after sign-in (ux-spec §5.2, D-0011): the user's own landing page when one is
 * set; otherwise All locations for anyone who sees more than one, else Today. Counter
 * workspaces join this rule when they exist (phase 4).
 */
export default async function Home() {
  const shell = await loadShell();
  if (shell.kind === "signed_out") redirect("/sign-in");
  if (shell.kind === "no_access") redirect("/suspended");
  if (shell.kind === "product_admin") redirect("/platform/organisations");
  if (shell.mustSetPassword) redirect("/set-password");
  if (shell.landingPage && shell.landingPage !== "/") redirect(shell.landingPage);
  const { ctx } = shell;
  if (ctx.user.isSuperAdmin || ctx.locations.length > 1) redirect("/all");
  redirect(ctx.user.isSuperAdmin || ctx.permissions.has("reports.view") ? "/today" : "/profile");
}
