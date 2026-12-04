import type { Metadata } from "next";
import { PageFrame } from "@/components/shell/page-frame";
import { getShellContext } from "@/lib/context/shell";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `Today · ${ctx.organisation.name}` };
}

export default async function TodayPage() {
  const ctx = await getShellContext();
  return (
    <PageFrame ctx={ctx} crumb="" title="Today">
      <section className="flex flex-1 flex-col rounded-panel border border-line bg-surface">
        <div className="flex h-13 items-center border-b border-line px-4">
          <h2 className="text-h3 font-semibold">Today</h2>
        </div>
        <div className="flex-1 p-4 text-table text-ink-2">The owner summary arrives with reports.</div>
      </section>
    </PageFrame>
  );
}
