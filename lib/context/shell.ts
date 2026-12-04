import "server-only";

import { cookies } from "next/headers";
import { cache } from "react";
import { GENERIC_LABELS } from "@/lib/labels/format";
import { DEFAULT_CLOCK } from "@/lib/time/clock";
import type { ShellContext, Theme } from "./types";

/**
 * Loads the signed-in user's shell context once per request.
 *
 * Phase 0: a fixed synthetic context so the shell can be reviewed on a preview
 * deployment before sign-in exists. Phase 1 replaces the body with one database
 * function call (`app_shell_context`) that returns the same shape.
 */
export const getShellContext = cache(async (): Promise<ShellContext> => {
  const jar = await cookies();
  const theme: Theme = jar.get("qd_theme")?.value === "dark" ? "dark" : "light";
  const navCollapsed = jar.get("qd_nav")?.value === "collapsed";
  const location = { id: "00000000-0000-0000-0000-000000000001", code: "01", name: "Location A", timeZone: "Asia/Kolkata" };
  return {
    organisation: { id: "00000000-0000-0000-0000-000000000000", orgNumber: "0000000000", name: "Preview", slug: "preview", country: "IN" },
    user: {
      id: "00000000-0000-0000-0000-0000000000aa",
      fullName: "Preview User",
      firstName: "Preview",
      employeeId: "E-001",
      roleName: "Super admin",
      avatarUrl: null,
      isSuperAdmin: true,
    },
    locations: [location],
    currentLocation: location,
    labels: GENERIC_LABELS,
    clock: { ...DEFAULT_CLOCK, timeZone: location.timeZone },
    theme,
    navCollapsed,
    permissions: new Set(["reports.view", "live.view", "bookings.view", "contacts.view", "displays.manage", "settings.manage"]),
    brandColour: null,
  };
});
