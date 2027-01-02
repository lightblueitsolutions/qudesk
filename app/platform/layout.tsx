import { FinishLeaving } from "@/components/offline/finish-leaving";
import { cookies } from "next/headers";
import { Sidebar } from "@/components/shell/sidebar";
import { requireProductAdmin } from "@/lib/context/platform";
import { buildProductAdminMenu } from "@/lib/nav/menu";

/** Platform console shell (ux-spec §10.20): same shell, its own menu. */
export default async function PlatformLayout({ children }: LayoutProps<"/platform">) {
  const admin = await requireProductAdmin();
  const collapsed = (await cookies()).get("qd_nav")?.value === "collapsed";
  const initials = admin.fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
  return (
    <div className="grid h-dvh grid-cols-[auto_minmax(0,1fr)] overflow-hidden bg-page">
      <FinishLeaving />
      <Sidebar
        entries={buildProductAdminMenu()}
        homeHref="/platform/organisations"
        subtitle="Platform console"
        profile={{ firstName: admin.fullName.trim(), secondLine: admin.username, secondLineIsId: false, avatarUrl: null, initials }}
        initialCollapsed={collapsed}
      />
      {children}
    </div>
  );
}
