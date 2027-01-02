import { phoneCodeOf, type ShellContext } from "@/lib/context/types";
import { businessDate, readClock } from "@/lib/time/clock";
import { CheckIn } from "@/components/arrival/check-in";
import { BookToken } from "@/components/booking/book-token";
import { Clock } from "./clock";
import { FoldButton, MenuButton } from "./menu-button";
import { LocationPicker } from "./location-picker";
import { NotificationBell } from "./notification-bell";
import { ProfileMenu } from "./profile-menu";
import { RefreshButton } from "./refresh-button";

interface TopBarProps {
  ctx: ShellContext;
  crumb: string;
  title: string;
  /** A short state beside the area's name, such as whether this counter's screen is on. */
  actions?: React.ReactNode;
  /** Says the place on a phone too: a page whose foot is a save bar has no other line for it. */
  place?: boolean;
}

/** Top bar (ux-spec §4.6): title block on the left; desk buttons, location, live and refresh, clock, bell and profile menu on the right. */
export function TopBar({ ctx, crumb, title, actions, place }: TopBarProps) {
  const loc = ctx.currentLocation;
  const initial = readClock(new Date(), ctx.clock);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const today = loc ? businessDate(new Date(), loc.timeZone, loc.dayStartHour) : "";
  return (
    <header className="qd-top">
      <MenuButton />
      <FoldButton shortcut={ctx.user.singleKeys} />
      <div className="qd-top__title">
        {/* A page with no area of its own says which place it is about. */}
        <div className={`flex min-w-0 items-center gap-2 text-caption text-ink-3 ${actions || place ? "" : "max-tablet:hidden"}`}>
          <p className={`truncate ${actions ? "max-tablet:hidden" : ""}`}>{crumb || loc?.name || ctx.organisation.name}</p>
          {actions}
        </div>
        <h1 className="truncate text-h1 font-semibold text-ink max-tablet:line-clamp-2 max-tablet:text-h3 max-tablet:leading-4.5 max-tablet:whitespace-normal" data-testid="page-title">{title}</h1>
      </div>
      <div className="flex min-w-0 items-center max-tablet:shrink-0 tablet:gap-2">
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
        <RefreshButton />
        <span className="hidden shrink-0 desktop:inline-flex"><Clock settings={ctx.clock} initial={initial} locationName={loc?.shortName ?? ""} /></span>
        <NotificationBell unread={ctx.unreadNotifications} />
      </div>
      {/* Profile menu with name, role, My profile and Sign out at every width (v6.1 §9.2, §9.3).
          Outside the scrolling group so its panel is not clipped on a phone. */}
      <ProfileMenu user={ctx.user} labels={ctx.labels} theme={ctx.theme} />
    </header>
  );
}
