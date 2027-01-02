import "server-only";

import { cookies } from "next/headers";
import { cache } from "react";
import { GENERIC_LABELS, resolveLabels, type LabelOverrides } from "@/lib/labels/format";
import { isSignedOut, Unreachable } from "@/lib/server/trouble";
import { hasSupabase } from "@/lib/supabase/env";
import { supabaseServer } from "@/lib/supabase/server";
import { DEFAULT_CLOCK, type DateFormat, type TimeFormat } from "@/lib/time/clock";
import type { ShellContext, ShellLocation, Theme } from "./types";

interface DbLocation {
  id: string; code: string; name: string; short_name: string | null; time_zone: string; time_format: TimeFormat; date_format: DateFormat;
  country: string; country_code: string; day_start_hour: number;
}

interface DbShell {
  kind: "tenant" | "product_admin" | "set_password" | "second_step" | "none";
  user: { id: string; full_name: string; username: string; employee_id: string | null; avatar_path: string | null;
    theme: Theme | null; landing_page: string | null; status: string; two_factor_by?: string | null; role_name?: string; ai_assistant?: boolean };
  entity: { id: string; org_number: string; slug: string; name: string; setup_completed?: boolean; location_word: string; location_word_plural: string;
    theme_colour: string | null; logo_path: string | null; default_country: string; default_country_code: string };
  is_super_admin: boolean;
  permissions: string[];
  locations: DbLocation[];
  location_id: string | null;
  labels: Record<string, [string, string]>;
  clock: { show: boolean | null; seconds: boolean | null; date: boolean | null };
  unread_notifications: number;
}

export type ShellResult =
  | { kind: "signed_out" }
  /** The database did not answer: not a sign-out (D-0288). */
  | { kind: "unavailable" }
  | { kind: "no_access" }
  /** The database gives this person nothing until they have chosen a password (D-0280). */
  | { kind: "set_password" }
  /** Two-factor applies and this session has not passed the second step: nothing opens until it has (D-0287). */
  | { kind: "second_step" }
  | { kind: "product_admin"; fullName: string; username: string; labels: ShellContext["labels"] }
  | { kind: "tenant"; ctx: ShellContext; landingPage: string | null };

const toLocation = (l: DbLocation): ShellLocation => ({ id: l.id, code: l.code, name: l.name, shortName: l.short_name?.trim() || l.name, timeZone: l.time_zone, dayStartHour: l.day_start_hour, countryCode: l.country_code, country: l.country });

export function labelsFrom(db: Record<string, [string, string]> | null | undefined, locationWord?: [string, string]) {
  const layer: LabelOverrides = {};
  for (const [k, [singular, plural]] of Object.entries(db ?? {})) (layer as Record<string, unknown>)[k] = { singular, plural };
  // The organisation's location word (07 §3.1) is stored on the organisation itself.
  const org: LabelOverrides = locationWord ? { location: { singular: locationWord[0], plural: locationWord[1] } } : {};
  return resolveLabels(org, layer);
}

/**
 * Loads the signed-in user's shell in one database call (`app_shell_context`), once per
 * request. The location comes from the `qd_location` cookie when it is one of theirs.
 */
export const loadShell = cache(async (): Promise<ShellResult> => {
  const jar = await cookies();
  const theme: Theme = jar.get("qd_theme")?.value === "dark" ? "dark" : "light";
  const navCollapsed = jar.get("qd_nav")?.value === "collapsed";

  if (!hasSupabase()) return previewShell(theme, navCollapsed);

  const supabase = await supabaseServer();
  const wanted = jar.get("qd_location")?.value ?? null;
  const { data, error } = await supabase.rpc("app_shell_context", { p_location_id: wanted });
  if (error && !isSignedOut(error)) return { kind: "unavailable" };
  if (error || !data) return { kind: "signed_out" };
  const s = data as DbShell;
  if (s.kind === "none") return { kind: "no_access" };
  if (s.kind === "set_password") return { kind: "set_password" };
  if (s.kind === "second_step") return { kind: "second_step" };
  if (s.kind === "product_admin") return { kind: "product_admin", fullName: s.user.full_name, username: s.user.username, labels: labelsFrom(s.labels) };

  // An org-level location-word override in labels wins over the organisation column.
  const labels = labelsFrom(s.labels, s.labels?.location ? undefined : [s.entity.location_word, s.entity.location_word_plural]);
  const current = s.locations.find((l) => l.id === s.location_id) ?? null;
  return {
    kind: "tenant",
    landingPage: s.user.landing_page,
    ctx: {
      organisation: { id: s.entity.id, orgNumber: s.entity.org_number, name: s.entity.name, slug: s.entity.slug, country: s.entity.default_country, countryCode: s.entity.default_country_code, setupCompleted: s.entity.setup_completed !== false },
      user: {
        id: s.user.id,
        fullName: s.user.full_name,
        firstName: s.user.full_name.trim(),
        employeeId: s.user.employee_id,
        roleName: s.user.role_name ?? "",
        avatarUrl: null,
        isSuperAdmin: s.is_super_admin,
        aiAssistant: s.user.ai_assistant === true,
        twoFactorBy: s.user.two_factor_by ?? null,
      },
      locations: s.locations.map(toLocation),
      currentLocation: current ? toLocation(current) : null,
      labels,
      clock: {
        ...DEFAULT_CLOCK,
        show: s.clock.show ?? DEFAULT_CLOCK.show,
        seconds: s.clock.seconds ?? DEFAULT_CLOCK.seconds,
        showDate: s.clock.date ?? DEFAULT_CLOCK.showDate,
        timeFormat: current?.time_format ?? DEFAULT_CLOCK.timeFormat,
        dateFormat: current?.date_format ?? DEFAULT_CLOCK.dateFormat,
        timeZone: current?.time_zone ?? DEFAULT_CLOCK.timeZone,
      },
      theme: s.user.theme ?? theme,
      navCollapsed,
      permissions: new Set(s.permissions),
      brandColour: s.entity.theme_colour,
      unreadNotifications: s.unread_notifications,
    },
  };
});

/** Synthetic shell for a local preview with no Supabase configured. */
function previewShell(theme: Theme, navCollapsed: boolean): ShellResult {
  const location = { id: "00000000-0000-0000-0000-000000000001", code: "01", name: "Location A", shortName: "Location A", timeZone: "Asia/Kolkata", dayStartHour: 4, countryCode: "+91" };
  return {
    kind: "tenant",
    landingPage: null,
    ctx: {
      organisation: { id: "00000000-0000-0000-0000-000000000000", orgNumber: "0000000000", name: "Preview", slug: "preview", country: "IN", countryCode: "+91", setupCompleted: true },
      user: { id: "00000000-0000-0000-0000-0000000000aa", fullName: "Preview User", firstName: "Preview", employeeId: "E-001", roleName: "Super admin", avatarUrl: null, isSuperAdmin: true, aiAssistant: false },
      locations: [location],
      currentLocation: location,
      labels: GENERIC_LABELS,
      clock: { ...DEFAULT_CLOCK, timeZone: location.timeZone },
      theme,
      navCollapsed,
      permissions: new Set(["reports.view", "live.view", "bookings.view", "contacts.view", "displays.view", "organisation.manage"]),
      brandColour: null,
      unreadNotifications: 0,
    },
  };
}

/** For a page or layout: like loadShell, but no answer from the database shows the page that says so and tries again (D-0288). */
export async function openShell(): Promise<Exclude<ShellResult, { kind: "unavailable" }>> {
  const r = await loadShell();
  if (r.kind === "unavailable") throw new Unreachable();
  return r;
}

/** For pages inside the signed-in layout, which has already redirected every other case. */
export async function getShellContext(): Promise<ShellContext> {
  const r = await openShell();
  if (r.kind !== "tenant") throw new Error("getShellContext called outside the tenant shell");
  return r.ctx;
}
