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
    <Link href={href} aria-current={active === id ? "page" : undefined}>{label}</Link>
  );
  return (
    <nav className="qd-tabs" aria-label={usersLabel}>
      {tab("users", "/settings/users", usersLabel)}
      {showRoles ? tab("roles", "/settings/roles", "Roles") : null}
      {showSessions ? tab("sessions", "/settings/users?view=sessions", "Sessions") : null}
    </nav>
  );
}
