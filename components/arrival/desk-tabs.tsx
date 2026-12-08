import Link from "next/link";
import { DoorOpen, Users } from "lucide-react";

/**
 * Tabs across the top of a front desk that runs waiting areas (D-0139): the desk itself,
 * then one tab per linked waiting area with its queue operator board.
 */
export function DeskTabs({ counterId, active, deskLabel, halls }: {
  counterId: string; active: string | null; deskLabel: string; halls: { id: string; label: string }[];
}) {
  const tab = (href: string, on: boolean, label: string, icon: React.ReactNode, key: string) => (
    <Link key={key} href={href} aria-current={on ? "page" : undefined} scroll={false}
      className={`-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-table ${on ? "border-brand font-semibold text-brand-text" : "border-transparent text-ink-2 hover:text-ink"}`}>
      {icon}{label}
    </Link>
  );
  return (
    <nav aria-label="Desk tabs" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
      {tab(`/w/${counterId}`, active === null, deskLabel, <DoorOpen size={15} aria-hidden />, "desk")}
      {halls.map((h) => tab(`/w/${counterId}?tab=${h.id}`, active === h.id, h.label, <Users size={15} aria-hidden />, h.id))}
    </nav>
  );
}
