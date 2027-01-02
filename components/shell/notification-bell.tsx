import { Bell } from "lucide-react";
import { MenuLink } from "@/components/shell/menu-link";

/** Bell with an unread count (07 §3.9), opening the notification centre. */
export function NotificationBell({ unread }: { unread: number }) {
  const shown = unread > 9 ? "9+" : String(unread);
  // The name holds what is seen, so that it can be said to a voice control.
  const label = unread ? `Notifications, ${shown} unread` : "Notifications";
  return (
    <MenuLink
      href="/notifications"
      aria-label={label}
      title="Notifications"
      className="relative inline-flex size-11 items-center justify-center rounded-control text-ink hover:bg-hover tablet:size-9"
    >
      <Bell size={16} />
      {unread > 0 ? (
        <span className="figures absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-link-down px-1 text-caption leading-none font-semibold text-white">
          {shown}
        </span>
      ) : null}
    </MenuLink>
  );
}
