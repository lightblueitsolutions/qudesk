/**
 * The per-request context every signed-in screen needs: who the user is, which
 * organisation and location they are in, their words, clock settings and permissions.
 * Loaded once per request (React cache) by `getShellContext()`.
 */
import type { Labels } from "@/lib/labels/format";
import type { ClockSettings } from "@/lib/time/clock";

export type Theme = "light" | "dark";

export interface ShellLocation {
  id: string;
  code: string;
  name: string;
  timeZone: string;
}

export interface ShellUser {
  id: string;
  fullName: string;
  firstName: string;
  employeeId: string | null;
  roleName: string;
  avatarUrl: string | null;
  isSuperAdmin: boolean;
}

export interface ShellContext {
  organisation: { id: string; orgNumber: string; name: string; slug: string; country: string; countryCode: string };
  user: ShellUser;
  locations: ShellLocation[];
  currentLocation: ShellLocation | null;
  labels: Labels;
  clock: ClockSettings;
  theme: Theme;
  navCollapsed: boolean;
  permissions: ReadonlySet<string>;
  /** Primary colour override (tenant theme colour), already contrast-checked. */
  brandColour: string | null;
  unreadNotifications: number;
}
