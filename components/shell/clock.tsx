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
      className="flex flex-col items-end justify-center border-l border-line pl-3 leading-none"
      title={`${locationName} time`}
      aria-live="off"
      data-testid="clock"
    >
      {settings.showDate && !compact ? (
        <span className="text-caption text-ink-3" data-testid="clock-date">
          {reading.date}
        </span>
      ) : null}
      <span className="flex items-baseline gap-1 whitespace-nowrap">
        <span className={`figures font-semibold tracking-[-0.02em] text-ink ${compact ? "text-counter" : "text-fig-s"}`} data-testid="clock-time">
          {reading.time}
        </span>
        {reading.period ? <span className="figures text-caption font-medium text-ink-3">{reading.period}</span> : null}
        {zone ? <span className="text-caption text-ink-3">{zone}</span> : null}
      </span>
    </div>
  );
}
