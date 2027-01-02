import Link from "next/link";
import { LogIn, Users } from "lucide-react";

/**
 * Tabs across the top of a front desk that runs waiting areas (D-0139): the desk itself,
 * then one tab per linked waiting area with its queue operator board.
 */
export function DeskTabs({ counterId, active, deskLabel, halls }: {
  counterId: string; active: string | null; deskLabel: string; halls: { id: string; label: string }[];
}) {
  const tab = (href: string, on: boolean, label: string, icon: React.ReactNode, key: string) => (
    <Link key={key} href={href} aria-current={on ? "page" : undefined} scroll={false}>{icon}{label}</Link>
  );
  return (
    <nav aria-label="Desk tabs" className="qd-tabs">
      {tab(`/w/${counterId}`, active === null, deskLabel, <LogIn size={16} aria-hidden />, "desk")}
      {halls.map((h) => tab(`/w/${counterId}?tab=${h.id}`, active === h.id, h.label, <Users size={16} aria-hidden />, h.id))}
    </nav>
  );
}
