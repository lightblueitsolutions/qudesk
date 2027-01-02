import { SkeletonCard, SkeletonChart, SkeletonRows, SkeletonText } from "@/components/ui/skeleton";

/** The areas of the menu, each with the shape its page has (v8.1 §25.1, D-0473). */
export type PageShape = "dashboard" | "live" | "board" | "list" | "bookings" | "report" | "settings" | "profile" | "counter" | "hall";

const box = (className: string, key?: number) => <span key={key} aria-hidden className={`qd-skeleton block ${className}`} />;
const many = (n: number, one: (i: number) => React.ReactNode) => Array.from({ length: n }, (_, i) => one(i));

const Table = ({ rows, columns }: { rows: number; columns: number }) => <table className="w-full table-fixed"><tbody><SkeletonRows rows={rows} columns={columns} /></tbody></table>;
const Figures = ({ n }: { n: number }) => (
  <div className="grid shrink-0 grid-cols-2 rounded-panel border border-line bg-surface tablet:grid-cols-3 desktop:grid-cols-6">
    {many(n, (i) => <div key={i} className="flex flex-col gap-2 p-4">{box("h-3 w-20")}{box("h-6 w-12")}{box("h-3 w-24 max-w-full")}</div>)}
  </div>
);
const Bar = ({ className = "h-16" }: { className?: string }) => <div className={`flex shrink-0 items-center gap-3 rounded-panel border border-line bg-surface px-4 ${className}`}>{box("h-9 w-60 max-w-full")}{box("h-9 w-20")}</div>;
const Fields = ({ n }: { n: number }) => <div className="grid gap-4 p-4 tablet:grid-cols-2">{many(n, (i) => <div key={i} className="flex flex-col gap-2">{box("h-3 w-24")}{box("h-10 w-full")}</div>)}</div>;
const Two = ({ main, side }: { main: React.ReactNode; side: React.ReactNode }) => (
  <div className="grid gap-4 mid:grid-cols-12"><div className="flex min-w-0 flex-col gap-4 mid:col-span-8">{main}</div><div className="flex min-w-0 flex-col gap-4 mid:col-span-4">{side}</div></div>
);

const SHAPES: Record<PageShape, () => React.ReactNode> = {
  dashboard: () => <><Figures n={6} /><Two main={<SkeletonCard><Table rows={5} columns={7} /><div className="p-4"><SkeletonChart className="h-40" /></div></SkeletonCard>} side={<SkeletonCard lines={5} />} /></>,
  live: () => <><Figures n={6} /><Two main={<SkeletonCard><Table rows={5} columns={6} /></SkeletonCard>} side={<SkeletonCard lines={4} />} /><SkeletonCard><Table rows={6} columns={6} /></SkeletonCard></>,
  board: () => <><Bar className="h-28" /><div className="grid shrink-0 grid-cols-2 gap-2 tablet:grid-cols-4">{many(4, (i) => <div key={i} className="flex h-14 items-center gap-3 rounded-panel border border-line bg-surface px-3">{box("size-8")}{box("h-4 w-24")}</div>)}</div><Bar className="h-24" /><SkeletonCard><Table rows={6} columns={8} /></SkeletonCard></>,
  bookings: () => <><Bar className="h-56" /><SkeletonCard><Table rows={10} columns={8} /></SkeletonCard></>,
  list: () => <><Bar /><SkeletonCard><Table rows={12} columns={6} /></SkeletonCard></>,
  report: () => <div className="grid gap-4 desktop:grid-cols-[var(--subnav)_minmax(0,1fr)]"><div className="hidden rounded-panel border border-line bg-surface p-4 desktop:block"><SkeletonText lines={14} /></div><SkeletonCard><Fields n={4} /><Table rows={6} columns={7} /><div className="p-4"><SkeletonChart className="h-40" /></div></SkeletonCard></div>,
  settings: () => <div className="grid gap-4 desktop:grid-cols-[var(--subnav)_minmax(0,1fr)] desktop:gap-6"><div className="hidden rounded-panel border border-line bg-surface p-4 desktop:block"><SkeletonText lines={16} /></div><div className="flex min-w-0 flex-col gap-4">{box("h-6 w-48")}{box("h-4 w-96 max-w-full")}<SkeletonCard><Fields n={4} /></SkeletonCard><SkeletonCard><Table rows={6} columns={4} /></SkeletonCard></div></div>,
  profile: () => <Two main={<SkeletonCard><Fields n={8} /></SkeletonCard>} side={<><SkeletonCard lines={8} /><SkeletonCard lines={3} /></>} />,
  counter: () => <div className="grid gap-4 narrow:grid-cols-[minmax(0,1fr)_360px]"><div className="flex min-w-0 flex-col gap-4"><SkeletonCard><div className="flex flex-col items-center gap-5 p-6">{box("h-14 w-full")}{box("h-16 w-80 max-w-full")}</div></SkeletonCard><SkeletonCard><Table rows={6} columns={6} /></SkeletonCard></div><div className="flex min-w-0 flex-col gap-4"><SkeletonCard lines={5} /><SkeletonCard lines={3} /></div></div>,
  hall: () => <><div className="grid gap-4 tablet:grid-cols-2 desktop:grid-cols-3">{many(6, (i) => <SkeletonCard key={i} lines={2} />)}</div><SkeletonCard lines={6} /></>,
};

/** Shown the moment a link is pressed, while the page's data loads: the page's own shape, so nothing jumps when it arrives. */
export function PageSkeleton({ shape }: { shape: PageShape }) {
  return (
    <div className="flex h-dvh min-w-0 flex-col" aria-busy="true" data-testid={`loading-${shape}`}>
      <p role="status" className="sr-only">Loading…</p>
      <div className="flex h-top shrink-0 items-center justify-between gap-4 border-b border-line bg-page px-3.5 tablet:px-5">{box("h-5 w-32")}{box("h-8 w-64 max-w-1/2")}</div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-3.5 tablet:p-5">{SHAPES[shape]()}</div>
    </div>
  );
}
