import { CheckList } from "./fields";
import type { ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";

/**
 * "Applies to" on every list (v8.1 §8.10, D-0460): all {location_plural}, those opened later too, or the ticked ones.
 * The ticks show only with Selected, by style alone. Someone who works at only some of them can't choose all.
 */
export function AppliesTo({ ctx, all, ids, mayAll }: { ctx: ShellContext; all: boolean; ids: readonly string[]; mayAll: boolean }) {
  const t = createT(ctx.labels);
  return (
    <fieldset className="group/applies flex flex-col gap-2">
      <legend className="qd-label mb-1">Applies to</legend>
      {mayAll ? <label className="flex items-center gap-2 text-table"><input type="radio" name="applies" value="all" defaultChecked={all} className="qd-check" />{t("All {location_plural}, new ones too")}</label> : null}
      <label className="flex items-center gap-2 text-table"><input type="radio" name="applies" value="some" defaultChecked={!all || !mayAll} className="qd-check" />{t("Selected {location_plural}")}</label>
      <div className="hidden pl-6 group-has-[input[value=some]:checked]/applies:block">
        <CheckList name="location_ids" options={ctx.locations.map((l) => ({ id: l.id, label: `${l.name} · ${l.code}` }))} checked={[...ids]} empty={t("No {location} yet.")} />
      </div>
    </fieldset>
  );
}
