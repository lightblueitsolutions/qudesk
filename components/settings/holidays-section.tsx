import { Copy, Plus } from "lucide-react";
import Link from "next/link";
import { copyHolidaysAction, removeHolidayAction, saveHolidayAction } from "@/lib/holidays/actions";
import { listHolidays, type HolidayRow } from "@/lib/holidays/data";
import { sampleHolidaySheet } from "@/lib/holidays/sheet";
import { seesAllLocations } from "@/lib/admin/data";
import type { ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { ERROR_MESSAGES } from "@/lib/server/errors";
import { appliesText } from "@/lib/settings/applies";
import { businessDate, formatBusinessDate, formatPlainDate } from "@/lib/time/clock";
import { screenById } from "@/lib/settings/screens";
import { ActionButton } from "@/components/ui/action-button";
import { DataTable } from "@/components/ui/data-table";
import { DateBox } from "@/components/ui/date-box";
import { Field, TextInput } from "@/components/ui/field";
import { Badge, Td } from "@/components/ui/panel";
import { AppliesTo } from "./applies-to";
import { Toggle } from "./fields";
import { HolidayImport } from "./heavy-forms";
import { Primary, RowActions, SettingsCard, SettingsPage } from "./layout";
import { ListSearch } from "./list-search";
import { RecordSheet } from "./record-sheet";

const PROBLEMS = ["missing_column", "invalid_name", "invalid_date", "invalid_dates", "holiday_past", "holiday_exists", "unknown_location", "locations_required", "invalid_location", "forbidden", "invalid_value"];

/** Holidays (v8.1 §8.11, D-0460): one list for the whole {organisation}; each holiday is for all, some or one of its {location_plural}. */
export async function HolidaysSection({ ctx, q, show }: { ctx: ShellContext; q: string; show: string }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const mayEdit = can("holidays.manage");
  const mayRemove = can("holidays.delete");
  const [all, mayAll] = await Promise.all([listHolidays(), ctx.user.isSuperAdmin || seesAllLocations(ctx.user.id)]);
  const over = show === "over";
  const words = q.trim().toLowerCase();
  const rows = all.filter((h) => h.over === over && (!words || h.name.toLowerCase().includes(words)));
  const names = new Map(ctx.locations.map((l) => [l.id, l.shortName]));
  const year = Number(businessDate(new Date(), ctx.clock.timeZone, ctx.currentLocation?.dayStartHour ?? 0).slice(0, 4));
  const day = (d: string) => formatPlainDate(d, ctx.clock.dateFormat);

  const fields = (h?: HolidayRow) => (
    <>
      <Field label="Name"><TextInput name="name" defaultValue={h?.name} required maxLength={80} placeholder="New Year's Day" /></Field>
      <div className="grid grid-cols-2 gap-4">
        {h?.started ? <Field label="First day"><input type="hidden" name="starts_on" value={h.starts_on} /><p className="flex h-10 items-center text-table text-ink">{day(h.starts_on)}</p></Field>
          : <Field label="First day"><DateBox aria-label="First day" name="starts_on" defaultValue={h?.starts_on} required className="w-full" /></Field>}
        <Field label="Last day (optional)"><DateBox aria-label="Last day (optional)" name="ends_on" defaultValue={h && h.ends_on !== h.starts_on ? h.ends_on : ""} className="w-full" /></Field>
      </div>
      <Toggle name="repeats_yearly" checked={h?.repeats_yearly ?? false} label="Every year on the same date" />
      {h?.started ? <>
        <input type="hidden" name="applies" value={h.all_locations ? "all" : "some"} />
        {h.location_ids.map((id) => <input key={id} type="hidden" name="location_ids" value={id} />)}
        <p className="text-table text-ink-2">{t("It has begun, so its first day and its {location_plural} stay as they are. Removing it ends it yesterday.")}</p>
      </> : <AppliesTo ctx={ctx} all={h ? h.all_locations : mayAll} ids={h?.location_ids ?? (ctx.currentLocation && !h ? [ctx.currentLocation.id] : [])} mayAll={mayAll} />}
      <p className="text-caption text-ink-3">{t("{Shift_plural} made by a pattern on these days are taken away. Those made by hand, or with {booking_plural}, stay until someone cancels them.")}</p>
    </>
  );

  return (
    <SettingsPage title={screenById("holidays")!.name} description={t(screenById("holidays")!.description)} scope="Every change is audited"
      actions={mayEdit ? <>
        <ActionButton action={copyHolidaysAction} fields={{ year: String(year) }} busy="Copying…" className="qd-btn qd-btn--secondary"><Copy size={16} aria-hidden />{`Copy from ${year - 1}`}</ActionButton>
        <HolidayImport dateFormat={ctx.clock.dateFormat} sample={sampleHolidaySheet(year + 1, ctx.locations.map((l) => l.code))} messages={Object.fromEntries(PROBLEMS.map((k) => [k, k === "missing_column" ? "This column is missing." : formatText(ERROR_MESSAGES[k] ?? k, ctx.labels)]))} />
      </> : null}>
      <ListSearch path="/settings/holidays" q={q} show={over ? "over" : ""} label="Search holidays" options={[{ id: "", label: "Coming" }, { id: "over", label: "Over" }]}
        add={mayEdit ? <RecordSheet title="Add holiday" triggerLabel={<><Plus size={16} aria-hidden />Add holiday</>} triggerClass="qd-btn qd-btn--primary" save={saveHolidayAction}>{fields()}</RecordSheet> : null} />
      <SettingsCard flush>
        <DataTable testId="holiday-list" head={["Holiday", "Days", "Applies to", ""]} rows={rows} keyOf={(h) => h.id}
          empty={words ? <>Nothing found. <Link href="/settings/holidays" className="text-brand-text underline">Show all</Link></> : over ? "No holiday is over yet." : "No holidays ahead. Add the first one, or upload a list."}
          row={(h) => {
            const stopOnly = h.past; // its first days are over: they stay as they were
            return (
              <>
                <Td><Primary sub={h.planned > 0 && !over ? t(h.planned === 1 ? "1 {shift} is still planned then" : "{n} {shift_plural} are still planned then", { n: h.planned }) : undefined}>{h.name}</Primary></Td>
                <Td nowrap>
                  <span className="figures">{h.ends_on === h.starts_on ? formatBusinessDate(h.starts_on, ctx.clock.dateFormat, true) : `${day(h.starts_on)} to ${day(h.ends_on)}`}</span>
                  {h.repeats_yearly ? <> <Badge>{h.repeat_until ? `Every year until ${day(h.repeat_until)}` : "Every year"}</Badge></> : null}
                </Td>
                <Td className="text-ink-2">{appliesText(h.all_locations ? null : h.location_ids, names, t("All {location_plural}"), t("other {location_plural}"))}</Td>
                <Td><RowActions>
                  {h.over || !h.may_change ? null : stopOnly
                    ? (mayRemove ? <ActionButton action={removeHolidayAction} fields={{ id: h.id }} done="It no longer comes back." className="qd-btn qd-btn--secondary qd-btn--sm">Stop repeating</ActionButton> : null)
                    : <RecordSheet title="Holiday" triggerLabel={mayEdit ? "Edit" : "View"} id={h.id} save={saveHolidayAction} remove={mayRemove ? removeHolidayAction : undefined} removeLabel="Remove holiday" canEdit={mayEdit}>{fields(h)}</RecordSheet>}
                </RowActions></Td>
              </>
            );
          }} />
      </SettingsCard>
    </SettingsPage>
  );
}
