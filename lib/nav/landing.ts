/**
 * Default landing pages (owner request; D-0110). A user's landing page is any screen their
 * role allows: a section, a single report, a Settings section, or one counter or hall desk.
 * This module is the single list of what can be chosen and what each choice needs; the
 * database function `private.landing_page_allowed` applies the same rules when a page is
 * saved, and the sign-in redirect applies them again in case the role changed since.
 */
import { GENERIC_LABELS, createT, type T } from "@/lib/labels/format";
import type { LabelKey } from "@/lib/labels/generic-pack";
import { REPORTS } from "@/lib/reports/catalogue";
import { MOVED_SECTIONS, settingsSections } from "./settings";

/** What a landing page needs. `any` is a list of permissions, one of which must be held. */
export interface LandingNeed {
  any: string[];
  /** The page only makes sense for someone who sees two or more locations. */
  multiLocation?: boolean;
  /** The path names one counter or hall, which must be at one of the user's locations. */
  record?: "counter" | "hall";
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SETTINGS = settingsSections(createT(GENERIC_LABELS));

/** The rule for one path, or null when the path is not a page that can be a landing page. */
export function landingNeed(path: string): LandingNeed | null {
  switch (path) {
    case "/all": return { any: [], multiLocation: true };
    case "/today": return { any: ["reports.view"] };
    case "/live": return { any: ["live.view"] };
    case "/bookings": return { any: ["bookings.view"] };
    case "/register": return { any: ["contacts.view"] };
    case "/shifts": return { any: ["shifts.view", "shifts.manage"] };
    case "/displays/preview": return { any: ["displays.manage"] }; // as the page, the menu and display_preview ask
    case "/counter": case "/notifications": case "/profile": return { any: [] };
  }
  let m = /^\/reports\/([a-z_]+)$/.exec(path);
  if (m) return REPORTS.some((r) => r.id === m![1]) ? { any: [`reports.${m[1]}.view`, "reports.all"] } : null;
  m = /^\/settings\/([a-z-]+)$/.exec(path);
  if (m) {
    const s = SETTINGS.find((x) => x.id === (MOVED_SECTIONS[m![1]!] ?? m![1])!.split("?")[0]);
    return s ? { any: s.permission } : null;
  }
  if (new RegExp(`^/w/hall/${UUID}$`).test(path)) return { any: ["calls.manage"], record: "hall" };
  if (new RegExp(`^/w/${UUID}$`).test(path)) return { any: [], record: "counter" };
  return null;
}

/** True when a holder of `permissions` may land on `path` (records are checked by the caller). */
export function landingAllowed(path: string, a: { permissions: ReadonlySet<string> | readonly string[]; isSuperAdmin: boolean; locationCount: number }): boolean {
  const need = landingNeed(path);
  if (!need) return false;
  if (need.multiLocation && a.locationCount < 2) return false;
  if (a.isSuperAdmin) return true;
  const has = (k: string) => (a.permissions instanceof Set ? a.permissions.has(k) : (a.permissions as readonly string[]).includes(k));
  return need.any.length === 0 || need.any.some(has);
}

/**
 * Where someone without a page of their own starts (ux-spec 5.2, D-0329): the comparison when they see two or more
 * locations; else Today for a super admin; else the counters they are assigned to, and Today or the profile without one.
 */
export function startPage(a: { isSuperAdmin: boolean; locationCount: number }): "/all" | "/today" | "counters" {
  if (a.locationCount > 1) return "/all";
  return a.isSuperAdmin ? "/today" : "counters";
}

export interface LandingOption {
  path: string;
  label: string;
  group: "Main" | "Reports" | "Workspaces" | "Settings" | "Personal";
  detail?: string;
  need: LandingNeed;
  /** For counters and halls: the location it belongs to, and for counters who is assigned. */
  locationId?: string;
  assignees?: string[];
}

export interface LandingRecords {
  counters: { id: string; name: string; type: string; location_id: string; locationName: string; assignees: string[] }[];
  halls: { id: string; name: string; location_id: string; locationName: string }[];
}

/** Every page that could be a landing page, before filtering for one user. */
export function landingOptions(t: T, records: LandingRecords): LandingOption[] {
  const main: [string, string][] = [
    ["/all", "Central dashboard"], ["/today", "Today"], ["/live", "Live view"], ["/bookings", t("{Booking_plural}")],
    ["/register", t("{Person_plural}")], ["/shifts", t("{Shift_plural}")], ["/displays/preview", t("{Counter_type.display} preview")],
  ];
  const out: LandingOption[] = main.map(([path, label]) => ({ path, label, group: "Main", need: landingNeed(path)! }));
  for (const r of REPORTS) out.push({ path: `/reports/${r.id}`, label: t(r.title), detail: `Report ${r.n}`, group: "Reports", need: landingNeed(`/reports/${r.id}`)! });
  out.push({ path: "/counter", label: t("Pick a {counter} each day"), detail: t("Asks which {counter} when they have several"), group: "Workspaces", need: { any: [] } });
  for (const c of records.counters) {
    out.push({
      path: `/w/${c.id}`, label: c.name, detail: `${t.word(`counter_type.${c.type}` as LabelKey)} · ${c.locationName}`, group: "Workspaces",
      need: { any: [], record: "counter" }, locationId: c.location_id, assignees: c.assignees,
    });
  }
  for (const h of records.halls) {
    out.push({ path: `/w/hall/${h.id}`, label: t("{name} · {Queue_operator} desk", { name: h.name ?? t.word("hall") }), detail: h.locationName, group: "Workspaces", need: { any: ["calls.manage"], record: "hall" }, locationId: h.location_id });
  }
  for (const s of settingsSections(t)) out.push({ path: `/settings/${s.id}`, label: s.label, detail: "Settings", group: "Settings", need: landingNeed(`/settings/${s.id}`)! });
  out.push({ path: "/notifications", label: "Notifications", group: "Personal", need: { any: [] } });
  out.push({ path: "/profile", label: "My profile", group: "Personal", need: { any: [] } });
  return out;
}

export interface LandingSubject {
  userId: string | null;
  permissions: readonly string[];
  isSuperAdmin: boolean;
  /** The locations the user works at (every location for an all-locations role). */
  locationIds: readonly string[];
}

/** The options one user may choose, given their role's permissions and their locations. */
export function optionsFor(all: LandingOption[], s: LandingSubject): LandingOption[] {
  const perms = new Set(s.permissions);
  return all.filter((o) => {
    if (!landingAllowed(o.path, { permissions: perms, isSuperAdmin: s.isSuperAdmin, locationCount: s.locationIds.length })) return false;
    if (o.need.record) {
      if (!s.isSuperAdmin && !s.locationIds.includes(o.locationId ?? "")) return false;
      if (o.need.record === "counter" && !s.isSuperAdmin && !perms.has("counters.manage")) {
        const a = o.assignees ?? [];
        return a.length === 0 || (s.userId !== null && a.includes(s.userId));
      }
    }
    return true;
  });
}
