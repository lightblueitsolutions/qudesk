import { Sidebar } from "@/components/shell/sidebar";
import { FinishLeaving } from "@/components/offline/finish-leaving";
import { SettingsLive } from "@/components/shell/settings-live";
import { redirect } from "next/navigation";
import { openShell } from "@/lib/context/shell";
import { createT, formatText } from "@/lib/labels/format";
import { buildTenantMenu, canOpenSettings, centralLink } from "@/lib/nav/menu";
import { canSee, settingsSections } from "@/lib/nav/settings";
import { buildWorkspaces, type WorkspaceRow } from "@/lib/nav/workspaces";
import { rpc } from "@/lib/server/rpc";
import { deskHallLinks } from "@/lib/calling/data";
import { DateStyleProvider } from "@/components/ui/date-style";

/** Signed-in shell (ux-spec §3.1): sidebar plus the page column, as a full-height grid. */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const shell = await openShell();
  if (shell.kind === "signed_out") redirect("/sign-in");
  if (shell.kind === "no_access") redirect("/suspended");
  if (shell.kind === "set_password") redirect("/set-password");
  if (shell.kind === "second_step") redirect("/two-factor");
  if (shell.kind === "product_admin") redirect("/platform/organisations");
  const ctx = shell.ctx;
  // First-login setup (v4.1 §2.5, D-0148): a Super Admin finishes it before any module.
  if (ctx.user.isSuperAdmin && !ctx.organisation.setupCompleted) redirect("/setup");
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const [ws, links] = ctx.currentLocation
    ? await Promise.all([rpc<WorkspaceRow[]>("my_workspaces", { p_location_id: ctx.currentLocation.id }), deskHallLinks().catch(() => [])])
    : [null, []];
  // A waiting area run from a front desk the user works opens as a tab on that desk (D-0139), not as its own entry.
  const rows = ws?.ok ? ws.data ?? [] : [];
  const myDesks = new Set(rows.filter((r) => r.kind === "counter" && r.type === "front_desk").map((r) => r.id));
  const viaDesk = new Set(links.filter((l) => myDesks.has(l.counter_id)).map((l) => l.hall_id));
  const workspaces = buildWorkspaces(rows.filter((r) => !(r.kind === "hall" && viaDesk.has(r.id))), t);
  const entries = buildTenantMenu({ t, can, locationCount: ctx.locations.length, isSuperAdmin: ctx.user.isSuperAdmin, hasWorkspaces: workspaces.length > 0 });
  const settingsOpen = canOpenSettings(ctx.permissions, ctx.user.isSuperAdmin);
  // Link straight to the first section the user may open, so a click is one round trip, not a redirect and a second one.
  const firstSection = settingsOpen ? settingsSections(t).find((s) => canSee(s, can)) : undefined;
  const initials = ctx.user.fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

  return (
    <DateStyleProvider format={ctx.clock.dateFormat}>
    <div className="qd-shell grid h-dvh grid-cols-[auto_minmax(0,1fr)] overflow-hidden bg-page">
      <Sidebar
        entries={entries}
        workspaces={workspaces}
        // Each person's own start page: "/" works it out (D-0110, D-0313).
        homeHref="/"
        // D-0131: the organisation's name sits under the logo; the top bar holds only the location selector.
        subtitle={ctx.organisation.name}
        pinned={centralLink({ locationCount: ctx.locations.length })}
        settings={
          settingsOpen
            ? { href: firstSection ? `/settings/${firstSection.id}` : "/settings", label: "Settings", icon: "settings", segment: "settings" }
            : { href: "/profile", label: "My profile", icon: "user", segment: "profile" }
        }
        profile={{
          firstName: ctx.user.firstName,
          secondLine: ctx.user.employeeId ?? formatText(ctx.user.roleName, ctx.labels),
          secondLineIsId: !!ctx.user.employeeId,
          avatarUrl: ctx.user.avatarUrl,
          initials,
        }}
        initialCollapsed={ctx.navCollapsed}
      />
      {children}
      <FinishLeaving />
      <SettingsLive entityId={ctx.organisation.id} />
    </div>
    </DateStyleProvider>
  );
}
