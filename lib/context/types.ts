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
  /** The location's short name for compact places (D-0129); the full name when none is set. */
  shortName: string;
  timeZone: string;
  /** The hour its business day begins (D-0310). */
  dayStartHour: number;
  /** The location's phone country code: its own override, else the organisation's (v4.1 §12.4). */
  countryCode: string;
  /** The location's country (ISO 3166-1), its own else the organisation's. */
  country?: string;
}

/** The country code every phone field starts from: the current location's, else the organisation's (v4.1 §12.4). */
export const phoneCodeOf = (ctx: { currentLocation: ShellLocation | null; organisation: { countryCode: string } }) =>
  ctx.currentLocation?.countryCode ?? ctx.organisation.countryCode;

/** " · <short name>" for page titles, or nothing with no current location (D-0129: no organisation name). */
export const placeSuffix = (ctx: { currentLocation: ShellLocation | null }) => (ctx.currentLocation ? ` · ${ctx.currentLocation.shortName}` : "");

export interface ShellUser {
  id: string;
  /** First and last name: for documents and initials. */
  fullName: string;
  /** Everywhere on screen: the preferred or first name, then the employee ID (v8.1 §7.4, D-0464). */
  displayName: string;
  roleName: string;
  avatarUrl: string | null;
  /** One letter alone may do something, such as B to book (D-0471). */
  singleKeys: boolean;
  isSuperAdmin: boolean;
  /** Their role requires two-factor and they have not set it up: from this moment on nothing opens without it (D-0287). */
  twoFactorBy?: string | null;
  /** Their role has the "AI assistant (MCP)" tick (Super Admin always) and their {organisation} may have it (v8.1 §22.6, D-0420). */
  aiAssistant: boolean;
}

/** "auto" folds the menu in Settings and on a narrow screen; the person's own choice wins, kept apart for Settings. */
export type MenuFold = "auto" | "fold" | "wide";
export interface MenuState { main: MenuFold; settings: MenuFold; /** Groups of the menu that are shut. */ shut: string[] }

export interface ShellContext {
  organisation: { id: string; orgNumber: string; name: string; slug: string; country: string; countryCode: string; setupCompleted: boolean; /** Month 1 to 12, or null for the usual one of the country (D-0467). */ financialYearStart: number | null };
  user: ShellUser;
  locations: ShellLocation[];
  currentLocation: ShellLocation | null;
  labels: Labels;
  clock: ClockSettings;
  theme: Theme;
  /** How this person left the left menu on this device (D-0490). */
  menu: MenuState;
  permissions: ReadonlySet<string>;
  /** Primary colour override (tenant theme colour), already contrast-checked. */
  brandColour: string | null;
  unreadNotifications: number;
}
