import { redirect } from "next/navigation";
import { loadShell } from "@/lib/context/shell";
import { chosenCounter, myCounters } from "@/lib/server/counters";

/**
 * Landing after sign-in (ux-spec §5.2, D-0011): the user's own landing page when one is
 * set; otherwise All locations for anyone who sees more than one; then a counter user's
 * workspace (the counter picker when they have several); else Today.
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
  if (ctx.currentLocation) {
    const list = await myCounters(ctx.currentLocation.id);
    const assigned = list.filter((c) => c.assigned);
    if (assigned.length === 1) redirect(`/w/${assigned[0]!.id}`);
    if (assigned.length > 1) {
      const chosen = await chosenCounter(ctx.currentLocation.id, assigned);
      redirect(chosen ? `/w/${chosen.id}` : "/counter");
    }
  }
  redirect(ctx.user.isSuperAdmin || ctx.permissions.has("reports.view") ? "/today" : "/profile");
}
