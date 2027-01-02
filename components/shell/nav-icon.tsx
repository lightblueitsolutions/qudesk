import {
  Activity, Calendar, CalendarCheck, CalendarClock, CircleCheck, Clock, Columns3, ConciergeBell, Footprints, Globe,
  LayoutDashboard, Monitor, Settings, ShieldCheck, User, Users, type LucideProps,
} from "lucide-react";
import type { NavIcon as NavIconName } from "@/lib/nav/menu";

const MAP = {
  globe: Globe, dashboard: LayoutDashboard, activity: Activity, calendar: Calendar, screen: Monitor, settings: Settings, user: User,
  desk: ConciergeBell, users: Users, "circle-check": CircleCheck, "columns-3": Columns3, "calendar-clock": CalendarClock,
  clock: Clock, footprints: Footprints, "calendar-check": CalendarCheck, "shield-check": ShieldCheck,
} satisfies Record<NavIconName, unknown>;

export function NavIcon({ name, ...props }: { name: NavIconName } & LucideProps) {
  const Icon = MAP[name];
  return <Icon size={16} strokeWidth={2} aria-hidden {...props} />;
}
