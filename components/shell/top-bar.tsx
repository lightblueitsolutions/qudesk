import { MapPin } from "lucide-react";
import type { ShellContext } from "@/lib/context/types";
import { readClock } from "@/lib/time/clock";
import { Clock } from "./clock";
import { LiveStatus } from "./live-status";
import { NotificationBell } from "./notification-bell";
import { RefreshButton } from "./refresh-button";
import { ThemeToggle } from "./theme-toggle";

interface TopBarProps {
  ctx: ShellContext;
  crumb: string;
  title: string;
  actions?: React.ReactNode;
}

/** Top bar (ux-spec §4.6): title block on the left; actions, location, live, refresh, theme, bell, clock on the right. */
export function TopBar({ ctx, crumb, title, actions }: TopBarProps) {
  const loc = ctx.currentLocation;
  const initial = readClock(new Date(), ctx.clock);
  return (
    <header className="z-[var(--z-top)] flex h-top shrink-0 items-center gap-3 border-b border-line bg-surface px-6">
      <div className="flex min-w-0 flex-1 flex-col">
        {crumb ? <span className="truncate text-caption text-ink-3">{crumb}</span> : null}
        <h1 className="truncate text-h1 font-semibold text-ink" data-testid="page-title">{title}</h1>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {actions}
        {loc ? (
          <span className="hidden h-8 items-center gap-1.5 rounded-control border border-line px-2.5 text-small text-ink-2 tablet:inline-flex" data-testid="location-chip">
            <MapPin size={16} strokeWidth={1.75} aria-hidden />
            <span className="hidden max-w-48 truncate desktop:inline">{loc.name}</span>
            <span className="figures text-ink-3">{loc.code}</span>
          </span>
        ) : null}
        <span className="hidden tablet:inline-flex"><LiveStatus /></span>
        <span className="hidden tablet:inline-flex"><RefreshButton /></span>
        <ThemeToggle initial={ctx.theme} />
        <NotificationBell unread={0} />
        <Clock settings={ctx.clock} initial={initial} locationName={loc?.name ?? ctx.organisation.name} />
      </div>
    </header>
  );
}
