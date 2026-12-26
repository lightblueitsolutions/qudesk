import { redirect } from "next/navigation";
import { openShell } from "@/lib/context/shell";
import { landingAllowed, landingNeed, startPage } from "@/lib/nav/landing";
import { chosenCounter, myCounters } from "@/lib/calling/data";
import { rpc } from "@/lib/server/rpc";

/**
 * Landing after sign-in (ux-spec §5.2, D-0011, D-0110): the user's own landing page when one
 * is set and their role still allows it (a counter or hall is checked by the database);
 * otherwise the Central dashboard for anyone who sees more than one location; Today for a
 * super admin of one location (D-0329); a counter user's workspace (the counter picker when
 * they have several); else Today.
 */
export default async function Home() {
  const shell = await openShell();
  if (shell.kind === "signed_out") redirect("/sign-in");
  if (shell.kind === "no_access") redirect("/suspended");
  if (shell.kind === "set_password") redirect("/set-password");
  if (shell.kind === "second_step") redirect("/two-factor");
  if (shell.kind === "product_admin") redirect("/platform/organisations");
  const { ctx } = shell;
  if (ctx.user.isSuperAdmin && !ctx.organisation.setupCompleted) redirect("/setup");
  const landing = shell.landingPage;
  if (landing && landingAllowed(landing, { permissions: ctx.permissions, isSuperAdmin: ctx.user.isSuperAdmin, locationCount: ctx.locations.length })) {
    if (!landingNeed(landing)?.record) redirect(landing);
    const r = await rpc<string | null>("my_landing_page");
    if (r.ok && r.data === landing) redirect(landing);
  }
  const start = startPage({ isSuperAdmin: ctx.user.isSuperAdmin, locationCount: ctx.locations.length });
  if (start !== "counters") redirect(start);
  if (ctx.currentLocation) {
    const list = await myCounters(ctx.currentLocation.id);
    const assigned = list.filter((c) => c.assigned);
    if (assigned.length === 1) redirect(`/w/${assigned[0]!.id}`);
    if (assigned.length > 1) {
      const chosen = await chosenCounter(ctx.currentLocation.id, assigned);
      redirect(chosen ? `/w/${chosen.id}` : "/counter");
    }
  }
  redirect(ctx.permissions.has("reports.view") ? "/today" : "/profile");
}
