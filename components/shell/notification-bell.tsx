import { Bell } from "lucide-react";
import { MenuLink } from "@/components/shell/menu-link";

/** Bell with an unread count (07 §3.9), opening the notification centre. */
export function NotificationBell({ unread }: { unread: number }) {
  const label = unread ? `Notifications, ${unread} unread` : "Notifications";
  return (
    <MenuLink
      href="/notifications"
      aria-label={label}
      title="Notifications"
      className="relative inline-flex size-8 items-center justify-center rounded-control text-ink-2 hover:bg-hover hover:text-ink"
    >
      <Bell size={18} strokeWidth={1.75} />
      {unread > 0 ? (
        <span className="figures absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-bad px-1 text-caption leading-none font-semibold text-on-brand">
          {unread > 9 ? "9+" : unread}
        </span>
      ) : null}
    </MenuLink>
  );
}
