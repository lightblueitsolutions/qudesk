import { phoneCodeOf, type ShellContext } from "@/lib/context/types";
import { readClock, zonedParts } from "@/lib/time/clock";
import { CheckIn } from "@/components/arrival/check-in";
import { BookToken } from "@/components/booking/book-token";
import { Clock } from "./clock";
import { MenuButton } from "./menu-button";
import { LiveStatus } from "./live-status";
import { LocationPicker } from "./location-picker";
import { NotificationBell } from "./notification-bell";
import { ProfileMenu } from "./profile-menu";
import { RefreshButton } from "./refresh-button";
import { ThemeToggle } from "./theme-toggle";

interface TopBarProps {
  ctx: ShellContext;
  crumb: string;
  title: string;
  actions?: React.ReactNode;
}

/** Top bar (ux-spec §4.6): title block on the left; actions, location, live, refresh, theme, bell, clock and profile menu on the right. */
export function TopBar({ ctx, crumb, title, actions }: TopBarProps) {
  const loc = ctx.currentLocation;
  const initial = readClock(new Date(), ctx.clock);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const today = loc ? (({ year, month, day }) => `${year}-${month}-${day}`)(zonedParts(new Date(), loc.timeZone)) : "";
  return (
    <header className="z-[var(--z-top)] flex h-top shrink-0 items-center gap-2 border-b border-line bg-surface px-2 tablet:gap-3 tablet:px-6">
      <MenuButton />
      <div className="flex min-w-0 flex-1 flex-col">
        {crumb ? <span className="truncate text-caption text-ink-3">{crumb}</span> : null}
        <h1 className="truncate text-h1 font-semibold text-ink" data-testid="page-title">{title}</h1>
      </div>
      <div className="flex min-w-0 shrink items-center gap-2 overflow-x-auto tablet:shrink-0 tablet:overflow-visible">
        {actions}
        {loc && can("visits.create") ? (
          <CheckIn labels={ctx.labels} locationId={loc.id} countryCode={phoneCodeOf(ctx)} timeZone={loc.timeZone} timeFormat={ctx.clock.timeFormat} />
        ) : null}
        {loc && can("bookings.create") ? (
          <BookToken
            labels={ctx.labels}
            locationId={loc.id}
            locationName={loc.name}
            organisationName={ctx.organisation.name}
            countryCode={phoneCodeOf(ctx)}
            timeZone={loc.timeZone}
            timeFormat={ctx.clock.timeFormat}
            today={today}
            canNoMobile={can("bookings.no_mobile")}
            canOverride={can("caps.override")}
            canWalkIn={can("visits.walk_in")}
          />
        ) : null}
        {loc ? <LocationPicker current={loc} locations={ctx.locations} label={ctx.labels.location.singular} /> : null}
        <span className="hidden tablet:inline-flex"><LiveStatus /></span>
        <RefreshButton />
        <ThemeToggle initial={ctx.theme} />
        <NotificationBell unread={ctx.unreadNotifications} />
        <span className="hidden tablet:inline-flex"><Clock settings={ctx.clock} initial={initial} locationName={loc?.shortName ?? ""} /></span>
      </div>
      {/* Profile menu with name, role, My profile and Sign out at every width (v6.1 §9.2, §9.3).
          Outside the scrolling group so its panel is not clipped on a phone. */}
      <ProfileMenu user={ctx.user} labels={ctx.labels} />
    </header>
  );
}
