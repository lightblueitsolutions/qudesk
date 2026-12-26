import type { ShellContext } from "@/lib/context/types";
import { cache } from "react";
import { createT } from "@/lib/labels/format";
import { rpc } from "@/lib/server/rpc";
import { formatPlainDate } from "@/lib/time/clock";

type Kind = "users" | "counters" | "displays";
interface Room { kind: Kind; used: number; included: number; most: number; until: string | null; full: boolean }
const NOUN: Record<Kind, string> = { users: "{user_plural}", counters: "{counter_plural}", displays: "{counter_type.display_plural}" };
const rooms = cache(() => rpc<Room[]>("my_plan_room"));

/**
 * One line above the list where something can be added, only when the plan is used up (D-0372).
 * Nothing that works is ever stopped, so the line speaks about new ones alone.
 */
export async function PlanRoom({ ctx, kind }: { ctx: ShellContext; kind: Kind }) {
  const t = createT(ctx.labels);
  const r = await rooms();
  const x = r.ok ? r.data.find((y) => y.kind === kind) : undefined;
  if (!x) return null;
  const n = { n: x.used, all: x.included };
  const noun = NOUN[kind];
  return (
    <p role="status" className="rounded-panel border border-warn bg-warn-bg px-4 py-3 text-table text-ink" data-testid="plan-room">
      {x.full ? t(`You use {n} ${noun} and your plan includes {all}. New ones can't be added. The ones you have go on working. Ask platform support for a bigger plan.`, n)
        : x.until ? t(`You use {n} ${noun} and your plan includes {all}. You can add up to {most} until {day}. After that, new ones can't be added. The ones you have go on working.`, { ...n, most: x.most, day: formatPlainDate(x.until, ctx.clock.dateFormat) })
          : t(`You use all {all} ${noun} your plan includes. A few more are allowed for 14 days. Ask platform support for a bigger plan.`, n)}
    </p>
  );
}
