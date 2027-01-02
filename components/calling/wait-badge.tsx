import { Badge } from "@/components/ui/panel";

/** How long somebody has waited: green under 10 minutes, amber under 30, red to 60, black after that (the prototype's four wait colours). */
export function WaitBadge({ minutes }: { minutes: number }) {
  return <Badge tone={minutes < 10 ? "ok" : minutes < 30 ? "warn" : minutes <= 60 ? "bad" : "black"}><span className="figures">{minutes} min</span></Badge>;
}
