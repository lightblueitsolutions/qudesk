import { Bell } from "lucide-react";

/** Bell with an unread count (07 §3.9). The panel arrives with the notification centre in phase 1. */
export function NotificationBell({ unread }: { unread: number }) {
  const label = unread ? `Notifications, ${unread} unread` : "Notifications";
  return (
    <button
      type="button"
      aria-label={label}
      title="Notifications"
      className="relative inline-flex size-8 items-center justify-center rounded-control text-ink-2 hover:bg-hover hover:text-ink"
    >
      <Bell size={18} strokeWidth={1.75} />
      {unread > 0 ? (
        <span className="figures absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-bad px-1 text-caption leading-none font-semibold text-white">
          {unread > 9 ? "9+" : unread}
        </span>
      ) : null}
    </button>
  );
}
