import "server-only";

import { cache } from "react";
import { loadShell } from "@/lib/context/shell";
import { numberLocale } from "@/lib/format/number";
import { DEFAULT_CLOCK, type DateFormat, type TimeFormat } from "@/lib/time/clock";

export interface RegionalSettings {
  country: string;
  countryCode: string;
  timeZone: string;
  timeFormat: TimeFormat;
  dateFormat: DateFormat;
  numberLocale: string;
}

/**
 * v6.1 §3.5 (D-0206): the one place screens read regional settings, once per request.
 * The current {location}'s own value wins, else the {organisation}'s.
 */
export const getRegionalSettings = cache(async (): Promise<RegionalSettings> => {
  const shell = await loadShell();
  if (shell.kind !== "tenant") {
    return { country: "IN", countryCode: "+91", timeZone: DEFAULT_CLOCK.timeZone, timeFormat: DEFAULT_CLOCK.timeFormat, dateFormat: DEFAULT_CLOCK.dateFormat, numberLocale: "en-IN" };
  }
  const { ctx } = shell;
  const loc = ctx.currentLocation;
  const country = loc?.country || ctx.organisation.country || "IN";
  return {
    country,
    countryCode: loc?.countryCode ?? ctx.organisation.countryCode,
    timeZone: ctx.clock.timeZone,
    timeFormat: ctx.clock.timeFormat,
    dateFormat: ctx.clock.dateFormat,
    numberLocale: numberLocale(country),
  };
});
