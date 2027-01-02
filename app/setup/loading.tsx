import { BareCard } from "@/components/auth/bare-card";
import { BareSkeleton } from "@/components/shell/bare-skeleton";
import { SkeletonCard } from "@/components/ui/skeleton";

export default function Loading() {
  return <BareCard forms><BareSkeleton lines={2} /><SkeletonCard lines={8} /><SkeletonCard lines={5} /></BareCard>;
}
