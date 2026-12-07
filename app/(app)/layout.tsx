import { Sidebar } from "@/components/shell/sidebar";
import { SettingsLive } from "@/components/shell/settings-live";
import { redirect } from "next/navigation";
import { loadShell } from "@/lib/context/shell";
import { createT, formatText } from "@/lib/labels/format";
import { buildTenantMenu, canOpenSettings } from "@/lib/nav/menu";
import { canSee, settingsSections } from "@/lib/nav/settings";
import { buildWorkspaces, type WorkspaceRow } from "@/lib/nav/workspaces";
import { rpc } from "@/lib/server/rpc";

/** Signed-in shell (ux-spec §3.1): sidebar plus the page column, as a full-height grid. */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const shell = await loadShell();
  if (shell.kind === "signed_out") redirect("/sign-in");
  if (shell.kind === "no_access") redirect("/suspended");
  if (shell.kind === "product_admin") redirect("/platform/organisations");
  if (shell.mustSetPassword) redirect("/set-password");
  const ctx = shell.ctx;
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const ws = ctx.currentLocation ? await rpc<WorkspaceRow[]>("my_workspaces", { p_location_id: ctx.currentLocation.id }) : null;
  const workspaces = ws?.ok ? buildWorkspaces(ws.data ?? [], t) : [];
  const entries = buildTenantMenu({ t, can, locationCount: ctx.locations.length, isSuperAdmin: ctx.user.isSuperAdmin, hasWorkspaces: workspaces.length > 0 });
  const settingsOpen = canOpenSettings(ctx.permissions, ctx.user.isSuperAdmin);
  // Link straight to the first section the user may open, so a click is one round trip, not a redirect and a second one.
  const firstSection = settingsOpen ? settingsSections(t).find((s) => canSee(s, can)) : undefined;
  const initials = ctx.user.fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

  return (
    <div className="grid h-dvh grid-cols-[auto_minmax(0,1fr)] overflow-hidden bg-page">
      <Sidebar
        entries={entries}
        workspaces={workspaces}
        homeHref="/today"
        // D-0129: the organisation name shows only in the top-bar selector; here, the location's short name.
        subtitle={ctx.currentLocation?.shortName ?? ""}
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
      <SettingsLive entityId={ctx.organisation.id} />
    </div>
  );
}
