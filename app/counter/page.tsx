import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FinishLeaving } from "@/components/offline/finish-leaving";
import { SignOutForm } from "@/components/offline/sign-out-form";
import { BareCard } from "@/components/auth/bare-card";
import { CounterPicker } from "@/components/counter/counter-picker";
import { openShell } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { chosenCounter, myCounters } from "@/lib/calling/data";

export const metadata: Metadata = { title: "Where are you working today?" };

const TYPE_ORDER = ["front_desk", "service", "touchpoint", "pipeline"];

/** Counter picker (ux-spec §5.2, template J). */
export default async function CounterPage() {
  const shell = await openShell();
  if (shell.kind !== "tenant") redirect("/");
  const { ctx } = shell;
  const t = createT(ctx.labels);
  const loc = ctx.currentLocation;
  const list = loc ? await myCounters(loc.id) : [];
  const assigned = list.filter((c) => c.assigned);
  const options = (assigned.length ? assigned : list)
    .sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const last = loc ? await chosenCounter(loc.id, list) : null;

  return (
    <BareCard>
      <FinishLeaving />
      {loc && options.length ? (
        <>
          <h1 className="font-display text-h1 text-ink">Where are you working today?</h1>
          <p className="mt-1 text-table text-ink-3">{loc.name}</p>
          <CounterPicker
            locationId={loc.id}
            preselected={last?.id ?? null}
            submitLabel="Open"
            counters={options.map((c) => ({ id: c.id, name: c.name, typeLabel: t.word(`counter_type.${c.type}` as Parameters<typeof t.word>[0]) }))}
          />
        </>
      ) : (
        <>
          <h1 className="font-display text-h1 text-ink">{t("You are not assigned to a {counter} yet")}</h1>
          <p className="mt-2 text-body text-ink-2">{t("Ask your {location} manager to assign you.")}</p>
          <SignOutForm className="mt-4">
            <button type="submit" className="qd-btn qd-btn--secondary w-full">Sign out</button>
          </SignOutForm>
        </>
      )}
    </BareCard>
  );
}
