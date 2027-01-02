import { SkeletonCard, SkeletonChart, SkeletonRows, SkeletonText } from "@/components/ui/skeleton";

/** The areas of the menu, each with the shape its page has (v8.1 §25.1, D-0473). */
export type PageShape = "dashboard" | "live" | "board" | "list" | "bookings" | "report" | "settings" | "profile" | "counter" | "hall";

const box = (className: string, key?: number) => <span key={key} aria-hidden className={`qd-skeleton block ${className}`} />;
const many = (n: number, one: (i: number) => React.ReactNode) => Array.from({ length: n }, (_, i) => one(i));

const Table = ({ rows, columns }: { rows: number; columns: number }) => <table className="w-full table-fixed"><tbody><SkeletonRows rows={rows} columns={columns} /></tbody></table>;
const Figures = ({ n, className }: { n: number; className: string }) => (
  <div className={`qd-figs shrink-0 ${className}`}>{many(n, (i) => <div key={i} className="flex flex-col gap-2 p-4">{box("h-3 w-20")}{box("h-6 w-12")}{box("h-3 w-24 max-w-full")}</div>)}</div>
);
const SIX = "tablet:grid-cols-3 mid:grid-cols-6";
const Tools = ({ left, right }: { left: string; right: string }) => <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">{box(`h-9 max-w-full ${left}`)}{box(`h-9 max-w-full ${right}`)}</div>;
const Find = () => <div className="p-4">{box("h-9 w-full")}</div>;
const Fields = ({ n }: { n: number }) => <div className="grid gap-4 p-4 tablet:grid-cols-2">{many(n, (i) => <div key={i} className="flex flex-col gap-2">{box("h-3 w-24")}{box("h-9 w-full")}</div>)}</div>;
const Plain = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => <div aria-hidden className={`min-w-0 rounded-panel border border-line bg-surface shadow-card ${className}`}>{children}</div>;
const Column = ({ children }: { children: React.ReactNode }) => <div className="flex min-w-0 flex-col gap-4">{children}</div>;
const Split = ({ main, side }: { main: React.ReactNode; side: React.ReactNode }) => <div className="qd-split"><Column>{main}</Column><Column>{side}</Column></div>;

const SHAPES: Record<Exclude<PageShape, "settings">, () => React.ReactNode> = {
  dashboard: () => <><Figures n={6} className={SIX} /><Split main={<><SkeletonCard><Table rows={5} columns={7} /></SkeletonCard><SkeletonCard><div className="p-4"><SkeletonChart className="h-40" /></div></SkeletonCard></>} side={<><SkeletonCard lines={2} /><SkeletonCard lines={5} /></>} /></>,
  live: () => <><Figures n={6} className={SIX} /><Split main={<SkeletonCard><Table rows={8} columns={6} /></SkeletonCard>} side={<><SkeletonCard lines={3} /><SkeletonCard lines={5} /></>} /></>,
  board: () => <><Tools left="w-96" right="w-56" /><Figures n={4} className="qd-figs--4" /><Plain><Table rows={12} columns={8} /></Plain></>,
  bookings: () => <><Tools left="w-120" right="w-0" /><Tools left="w-0" right="w-96" /><div className="grid shrink-0 gap-4 tablet:grid-cols-2 desktop:grid-cols-3">{many(6, (i) => <Plain key={i} className="p-4"><SkeletonText lines={3} /></Plain>)}</div><SkeletonCard><Table rows={6} columns={8} /></SkeletonCard></>,
  list: () => <Plain><Find /><Table rows={14} columns={6} /></Plain>,
  report: () => <><Tools left="w-120" right="w-0" /><Tools left="w-96" right="w-40" /><Split main={<SkeletonCard><Table rows={10} columns={6} /></SkeletonCard>} side={<SkeletonCard><div className="p-4"><SkeletonChart className="h-40" /></div></SkeletonCard>} /></>,
  profile: () => <div className="grid items-start gap-4 mid:grid-cols-2"><Column><SkeletonCard><Fields n={8} /></SkeletonCard><SkeletonCard lines={3} /></Column><Column><SkeletonCard lines={8} /><SkeletonCard lines={3} /></Column></div>,
  counter: () => <div className="qd-work"><Column><Plain><div className="flex flex-col items-center gap-5 p-6">{box("h-24 w-60 max-w-full")}{box("h-5 w-40")}{box("h-4 w-32")}</div></Plain>{box("h-15 w-full")}<SkeletonCard lines={4} /></Column><Column><SkeletonCard lines={5} /><SkeletonCard lines={3} /></Column></div>,
  hall: () => <div className="qd-work"><div className="grid gap-4 tablet:grid-cols-2 desktop:grid-cols-3">{many(6, (i) => <SkeletonCard key={i} lines={6} />)}</div><Column><SkeletonCard lines={4} /><SkeletonCard lines={4} /></Column></div>,
};

/** Shown the moment a link is pressed, while the page's data loads: the page's own shape, so nothing jumps when it arrives. */
export function PageSkeleton({ shape }: { shape: PageShape }) {
  return (
    <div className="flex h-dvh min-w-0 flex-col" aria-busy="true" data-testid={`loading-${shape}`}>
      <p role="status" className="sr-only">Loading…</p>
      <div className="flex h-top shrink-0 items-center justify-between gap-4 border-b border-line bg-page px-3.5 tablet:px-5">{box("h-5 w-32")}{box("h-8 w-64 max-w-1/2")}</div>
      {shape === "settings" ? (
        <div className="flex min-h-0 flex-1">
          <div className="qd-setnav"><div className="flex flex-col gap-4 p-2">{box("h-9 w-full")}<SkeletonText lines={18} /></div></div>
          <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-hidden p-3.5 tablet:p-5">{box("h-6 w-48")}{box("h-4 w-96 max-w-full")}<Plain><Table rows={12} columns={4} /></Plain></div>
        </div>
      ) : <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-3.5 tablet:p-5">{SHAPES[shape]()}</div>}
    </div>
  );
}
