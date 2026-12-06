import {
  Activity, ArrowRightToLine, BookUser, Building2, Calendar, CalendarClock, ChartColumn, CircleCheck, Columns3,
  Gauge, Globe, House, Layers, Monitor, Receipt, Rocket, Settings, Shield, Tv, User, Users,
  type LucideProps,
} from "lucide-react";
import type { NavIcon as NavIconName } from "@/lib/nav/menu";

const MAP = {
  globe: Globe, home: House, layers: Layers, activity: Activity, calendar: Calendar,
  "book-user": BookUser, "chart-column": ChartColumn, tv: Tv, settings: Settings, user: User,
  building: Building2, rocket: Rocket, receipt: Receipt, gauge: Gauge, shield: Shield,
  monitor: Monitor, users: Users, "circle-check": CircleCheck, "arrow-right-to-line": ArrowRightToLine, "columns-3": Columns3, "calendar-clock": CalendarClock,
} satisfies Record<NavIconName, unknown>;

export function NavIcon({ name, ...props }: { name: NavIconName } & LucideProps) {
  const Icon = MAP[name];
  return <Icon size={18} strokeWidth={1.75} aria-hidden {...props} />;
}
