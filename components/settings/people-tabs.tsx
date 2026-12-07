import Link from "next/link";

/** {User_plural} and Roles are two views of one job, so they share a tab row (D-0130). */
export function PeopleTabs({ active, usersLabel }: { active: "users" | "roles"; usersLabel: string }) {
  const tab = (id: "users" | "roles", label: string) => (
    <Link href={`/settings/${id}`} aria-current={active === id ? "page" : undefined}
      className={`inline-flex h-9 items-center rounded-control px-4 text-table ${active === id ? "bg-surface font-semibold text-ink shadow-sm ring-1 ring-line" : "text-ink-2 hover:text-ink"}`}>
      {label}
    </Link>
  );
  return <div className="inline-flex w-fit gap-1 rounded-panel bg-sunken p-1">{tab("users", usersLabel)}{tab("roles", "Roles")}</div>;
}
