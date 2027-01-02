"use client";

import { useEffect, useState } from "react";
import { readClock, zoneAbbreviation, type ClockReading, type ClockSettings } from "@/lib/time/clock";

interface ClockProps {
  settings: ClockSettings;
  /** The reading rendered on the server, so first paint already shows the location time. */
  initial: ClockReading;
  locationName: string;
  compact?: boolean;
}

/**
 * Top-bar clock (ux-spec §4.6 item 8). Always the location's zone, never the device's.
 * Ticks once a second aligned to the second boundary (setTimeout, not a drifting
 * setInterval) and never calls the server.
 */
export function Clock({ settings, initial, locationName, compact = false }: ClockProps) {
  const [reading, setReading] = useState<ClockReading>(initial);
  const [zone, setZone] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const tick = () => {
      const now = new Date();
      setReading(readClock(now, settings));
      const sameOffset =
        now.toLocaleString("en-US", { timeZone: deviceZone }) === now.toLocaleString("en-US", { timeZone: settings.timeZone });
      setZone(sameOffset ? null : zoneAbbreviation(now, settings.timeZone));
      timer = setTimeout(tick, 1000 - now.getMilliseconds());
    };
    timer = setTimeout(tick, 0);
    return () => clearTimeout(timer);
  }, [settings]);

  if (!settings.show) return null;

  return (
    <div
      className="flex flex-col items-end pl-1.5 whitespace-nowrap"
      title={`${locationName} time`}
      aria-live="off"
      data-testid="clock"
    >
      <span className="figures flex items-baseline gap-1 text-body leading-4.5 font-semibold text-ink">
        <span data-testid="clock-time">{reading.time}</span>
        {reading.period ? <span>{reading.period}</span> : null}
        {zone ? <span className="text-caption font-normal text-ink-3">{zone}</span> : null}
      </span>
      {settings.showDate && !compact ? (
        <span className="figures text-caption leading-3.5 text-ink-3" data-testid="clock-date">
          {reading.date}
        </span>
      ) : null}
    </div>
  );
}
