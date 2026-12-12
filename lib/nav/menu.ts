/**
 * Builds the left menu for one user (ux-spec §4.3). Order is fixed; an item shows only
 * when the user's role holds the named permission. Words come from the label helper.
 */
import type { T } from "@/lib/labels/format";
import { firstReport } from "@/lib/permissions/reports";
import { visibleScreens } from "@/lib/settings/screens";

export type NavIcon =
  | "globe" | "home" | "layers" | "activity" | "calendar" | "book-user" | "chart-column" | "tv"
  | "settings" | "user" | "building" | "rocket" | "receipt" | "gauge" | "shield"
  | "monitor" | "users" | "circle-check" | "arrow-right-to-line" | "columns-3" | "calendar-clock";

export interface NavLink {
  kind: "link";
  id: string;
  label: string;
  href: string;
  icon: NavIcon;
  /** Route segment that marks this item active. */
  segment: string;
  count?: number;
}
export interface NavLabel { kind: "label"; id: string; label: string }
/** Where the Workspaces group goes; its items come from `buildWorkspaces`. */
export interface NavWorkspaces { kind: "workspaces"; id: string; label: string }
export type NavEntry = NavLink | NavLabel | NavWorkspaces;

export interface MenuInput {
  t: T;
  can: (permission: string) => boolean;
  locationCount: number;
  isSuperAdmin: boolean;
  /** The user has at least one counter or hall desk at the current location. */
  hasWorkspaces?: boolean;
}

/**
 * Central dashboard (D-0230): a fixed item at the foot of the menu, just above Settings, for
 * anyone who sees two or more locations. It sits outside the scrolling list, so it never moves.
 */
export function centralLink({ locationCount, isSuperAdmin }: Pick<MenuInput, "locationCount" | "isSuperAdmin">): NavLink | null {
  if (!isSuperAdmin && locationCount < 2) return null;
  return { kind: "link", id: "all", label: "Central dashboard", href: "/all", icon: "globe", segment: "all" };
}

export function buildTenantMenu({ t, can, hasWorkspaces }: MenuInput): NavEntry[] {
  const out: NavEntry[] = [];
  if (can("reports.view")) out.push({ kind: "link", id: "today", label: "Today", href: "/today", icon: "home", segment: "today" });
  if (hasWorkspaces) out.push({ kind: "workspaces", id: "workspaces", label: "Workspaces" });

  const locationItems: NavLink[] = [];
  if (can("live.view")) locationItems.push({ kind: "link", id: "live", label: "Live view", href: "/live", icon: "activity", segment: "live" });
  if (can("bookings.view")) locationItems.push({ kind: "link", id: "bookings", label: t("{Booking_plural}"), href: "/bookings", icon: "calendar", segment: "bookings" });
  if (can("shifts.view") || can("shifts.manage")) locationItems.push({ kind: "link", id: "shifts", label: t("{Shift_plural}"), href: "/shifts", icon: "calendar-clock", segment: "shifts" });
  if (can("contacts.view")) locationItems.push({ kind: "link", id: "register", label: t("{Person_plural}"), href: "/register", icon: "book-user", segment: "register" });
  const report = firstReport(can);
  if (report) locationItems.push({ kind: "link", id: "reports", label: "Reports", href: `/reports/${report}`, icon: "chart-column", segment: "reports" });
  if (can("displays.manage")) locationItems.push({ kind: "link", id: "displays", label: t("{Counter_type.display} preview"), href: "/displays/preview", icon: "tv", segment: "displays" });
  if (locationItems.length) {
    out.push({ kind: "label", id: "location-label", label: t.word("location") });
    out.push(...locationItems);
  }
  return out;
}

/** Product admin (tier 0) menu (ux-spec §4.3; LBIT D2.2). */
export function buildProductAdminMenu(): NavEntry[] {
  return [
    { kind: "link", id: "orgs", label: "Organisations", href: "/platform/organisations", icon: "building", segment: "organisations" }, // words-ok: product admin console names tenants, not a tenant noun
    { kind: "link", id: "onboard", label: "Onboarding", href: "/platform/onboarding", icon: "rocket", segment: "onboarding" },
    { kind: "link", id: "plans", label: "Plans", href: "/platform/plans", icon: "receipt", segment: "plans" },
    { kind: "link", id: "usage", label: "Usage", href: "/platform/usage", icon: "gauge", segment: "usage" },
    { kind: "link", id: "support", label: "Support access log", href: "/platform/support", icon: "shield", segment: "support" },
  ];
}

/** True when the user may open Settings: they can see at least one settings screen (v6 §8.3). */
export function canOpenSettings(permissions: ReadonlySet<string>, isSuperAdmin: boolean): boolean {
  if (isSuperAdmin) return true;
  return visibleScreens((k) => permissions.has(k)).length > 0;
}
