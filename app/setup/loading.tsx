import { BareSkeleton } from "@/components/shell/bare-skeleton";
import { SkeletonCard } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <main className="min-h-dvh bg-page">
      <div className="mx-auto flex max-w-240 flex-col gap-8 p-4 tablet:p-8">
        <BareSkeleton lines={2} />
        <SkeletonCard lines={8} />
        <SkeletonCard lines={5} />
      </div>
    </main>
  );
}
