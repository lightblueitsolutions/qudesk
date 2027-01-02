import { BareCard } from "@/components/auth/bare-card";
import { BareSkeleton } from "@/components/shell/bare-skeleton";

export default function Loading() {
  return <BareCard><BareSkeleton tall /></BareCard>;
}
