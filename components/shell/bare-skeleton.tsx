import { SkeletonText } from "@/components/ui/skeleton";

/** What stands in a page without the menu until it is there: said once, and grey lines in its place. */
export function BareSkeleton({ lines = 3, tall = false }: { lines?: number; /** With room for fields under the text. */ tall?: boolean }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <p role="status" className="sr-only">Loading…</p>
      <span aria-hidden className="qd-skeleton block h-6 w-2/3" />
      <SkeletonText lines={lines} />
      {tall ? [0, 1, 2].map((i) => <span key={i} aria-hidden className="qd-skeleton block h-11 w-full" />) : null}
    </div>
  );
}
