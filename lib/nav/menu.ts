/**
 * Builds the left menu for one user (ux-spec §4.3, D-0490): four groups in a fixed order. An item shows only when the
 * user's role holds the named permission, and a group only when it has an item. Words come from the label helper.
 */
import type { T } from "@/lib/labels/format";
import { canSeeReport } from "@/lib/permissions/reports";
import { REPORT_FAMILIES } from "@/lib/reports/families";
import { visibleScreens } from "@/lib/settings/screens";
import type { WorkspaceItem } from "./workspaces";

export type NavIcon =
  | "globe" | "dashboard" | "activity" | "calendar" | "screen" | "settings" | "user" | "desk" | "users" | "circle-check"
  | "columns-3" | "calendar-clock" | "clock" | "footprints" | "calendar-check" | "shield-check";

export interface NavLink {
  id: string;
  label: string;
  href: string;
  icon: NavIcon;
  /** Addresses that mark this item active, each with everything under it. */
  paths: string[];
}
export interface NavGroup { id: string; label: string; items: NavLink[] }
/** Counters of one type. Without a label the items stand straight under the group's own title. */
export interface CounterGroup { id: string; label: string | null; items: WorkspaceItem[] }
export interface Menu { overview: NavGroup; counters: { id: string; label: string; groups: CounterGroup[] }; planning: NavGroup; reports: NavGroup }

export interface MenuInput { t: T; can: (permission: string) => boolean; workspaces?: WorkspaceItem[] }

export const isHere = (paths: string[], path: string) => paths.some((p) => path === p || path.startsWith(`${p}/`));

/**
 * Central dashboard (D-0230): a fixed item at the foot of the menu, just above Settings, for
 * anyone who sees two or more locations. It sits outside the scrolling list, so it never moves.
 */
export function centralLink({ locationCount }: { locationCount: number }): NavLink | null {
  if (locationCount < 2) return null;
  return { id: "all", label: "Central dashboard", href: "/all", icon: "globe", paths: ["/all"] };
}

/** Counters by type, in the order a visit meets them. A hall desk stands with the front desks: both look after who waits. */
function counterGroups(items: WorkspaceItem[], t: T): CounterGroup[] {
  const of = (...types: WorkspaceItem["type"][]) => items.filter((i) => types.includes(i.type));
  const groups = [
    { id: "front_desk", label: t("{Counter_type.front_desk_plural}"), items: of("front_desk", "hall") },
    { id: "service", label: t("{Counter_type.service_plural}"), items: of("service") },
    { id: "pipeline", label: t("{Counter_type.pipeline_plural}"), items: of("pipeline") },
    { id: "touchpoint", label: t("{Counter_type.touchpoint_plural}"), items: of("touchpoint") },
  ].filter((g) => g.items.length > 0);
  return items.length < 2 ? groups.map((g) => ({ ...g, label: null })) : groups;
}

export function buildTenantMenu({ t, can, workspaces = [] }: MenuInput): Menu {
  const link = (id: string, label: string, href: string, icon: NavIcon, paths = [href]): NavLink => ({ id, label, href, icon, paths });
  const only = (...items: (NavLink | false)[]) => items.filter((i): i is NavLink => i !== false);
  return {
    overview: {
      id: "overview", label: "Overview",
      items: only(
        can("reports.view") && link("today", "Today", "/today", "dashboard"),
        can("live.view") && link("live", "Live view", "/live", "activity"),
        can("displays.manage") && link("displays", t("{Counter_type.display} preview"), "/displays/preview", "screen", ["/displays"]),
      ),
    },
    counters: { id: "counters", label: t("{Counter_plural}"), groups: counterGroups(workspaces, t) },
    planning: {
      id: "planning", label: "Planning",
      items: only(
        can("bookings.view") && link("bookings", t("{Booking_plural}"), "/bookings", "calendar"),
        (can("shifts.view") || can("shifts.manage")) && link("shifts", t("{Shift_plural}"), "/shifts", "calendar-clock"),
        can("contacts.view") && link("register", t("{Person_plural}"), "/register", "users"),
      ),
    },
    reports: {
      id: "reports", label: "Reports",
      // Each family opens at the first report this person may see, and is marked on every report it holds.
      items: REPORT_FAMILIES.flatMap((f) => {
        const mine = f.reports.filter((r) => canSeeReport(can, r));
        return mine.length ? [link(`reports-${f.id}`, t(f.title), `/reports/${mine[0]}`, f.icon, f.reports.map((r) => `/reports/${r}`))] : [];
      }),
    },
  };
}

/** True when the user may open Settings: they can see at least one settings screen (v6 §8.3). */
export function canOpenSettings(permissions: ReadonlySet<string>, isSuperAdmin: boolean): boolean {
  if (isSuperAdmin) return true;
  return visibleScreens((k) => permissions.has(k)).length > 0;
}
