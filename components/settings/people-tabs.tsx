import Link from "next/link";

type Tab = "users" | "roles" | "sessions";

/**
 * {User_plural}, Roles and Sessions are views of one job, so they share a tab row (D-0130).
 * Sessions is the Super Admin's (v6.1 §5.5, D-0201).
 */
export function PeopleTabs({ active, usersLabel, showRoles = true, showSessions = false }: {
  active: Tab; usersLabel: string; showRoles?: boolean; showSessions?: boolean;
}) {
  const tab = (id: Tab, href: string, label: string) => (
    <Link href={href} aria-current={active === id ? "page" : undefined}
      className={`inline-flex h-9 items-center rounded-control px-4 text-table ${active === id ? "bg-surface font-semibold text-ink shadow-sm ring-1 ring-line" : "text-ink-2 hover:text-ink"}`}>
      {label}
    </Link>
  );
  return (
    <div className="inline-flex w-fit gap-1 rounded-panel bg-sunken p-1">
      {tab("users", "/settings/users", usersLabel)}
      {showRoles ? tab("roles", "/settings/roles", "Roles") : null}
      {showSessions ? tab("sessions", "/settings/users?view=sessions", "Sessions") : null}
    </div>
  );
}
