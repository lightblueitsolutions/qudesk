import { deleteRecordAction, saveRecordAction } from "@/lib/setup/actions";
import type { ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { ERROR_MESSAGES } from "@/lib/server/errors";
import { listClosedDates, listCounters, listHalls, listPatterns, listProviders, listShifts, type PatternRow, type ShiftRow } from "@/lib/setup/data";
import { Field, TextInput } from "@/components/ui/field";
import { Table, Td } from "@/components/ui/panel";
import { EmptyNote, Primary, RowActions, SettingsCard, SettingsPage } from "./layout";
import { CapField, Select } from "./fields";
import { RecordSheet } from "./record-sheet";
import { nextDayNote } from "@/lib/shifts/board";
import { businessDate, formatBusinessDate, formatDayMonth, formatPlainDate } from "@/lib/time/clock";
import { screenById } from "@/lib/settings/screens";
import { ClosedDateForm } from "./setup-client";
import { DateBox } from "@/components/ui/date-box";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Monday of the week holding `iso`. */
export function mondayOf(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return addDays(iso, -((d.getUTCDay() + 6) % 7));
}

type Loc = NonNullable<ShellContext["currentLocation"]>;
/** Fixed English screen name (v6 §8.2). */
const PATTERNS_NAME = screenById("shift-patterns")!.name;

/** Data and form fields shared by the week list (/shifts), Shift Patterns and Holidays. */
async function shiftKit(ctx: ShellContext, loc: Loc, week: string | null) {
  const t = createT(ctx.labels);
  const tz = loc.timeZone ?? ctx.clock.timeZone;
  const today = businessDate(new Date(), tz, loc.dayStartHour);
  const monday = mondayOf(week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? week : today);
  const sunday = addDays(monday, 6);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);

  const [shifts, counters, halls, { rows: providers, locations: provLocs }, patterns, closed] = await Promise.all([
    listShifts(loc.id, monday, sunday), listCounters(loc.id), listHalls(loc.id), listProviders(), listPatterns(loc.id), listClosedDates(loc.id, today),
  ]);
  const here = providers.filter((p) => (provLocs.get(p.id) ?? []).includes(loc.id));
  const service = counters.filter((c) => c.type === "service");
  const counterName = new Map(counters.map((c) => [c.id, c.name]));
  const providerOpts = here.map((p) => ({ id: p.id, label: p.name }));
  const counterOpts = service.map((c) => ({ id: c.id, label: c.name }));
  const hallOpts = halls.map((h) => ({ id: h.id, label: h.name ?? t.word("hall") }));
  const time = (iso: string) => new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: ctx.clock.timeFormat === "12h", timeZone: tz }).format(new Date(iso));
  const hhmm = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(new Date(iso));
  const caps = (a: number | string | null | undefined, b: number | string | null | undefined, c: number | string | null | undefined) => [a, b, c].map((x) => (x === null || x === undefined || x === "" ? "–" : x)).join("/");

  const saveShift = saveRecordAction.bind(null, "shift");
  const cancelShift = deleteRecordAction.bind(null, "shift");
  const savePattern = saveRecordAction.bind(null, "shift_pattern");
  const deletePattern = deleteRecordAction.bind(null, "shift_pattern");
  const messages = Object.fromEntries(Object.entries(ERROR_MESSAGES).map(([k, v]) => [k, formatText(v, ctx.labels)]));

  const capFields = (s?: { prebook_cap?: number | string | null; prebook_block?: string; walkin_cap?: number | string | null; walkin_block?: string; online_cap?: number | string | null; online_block?: string; overrun_minutes?: number }) => (
    <>
      <CapField prefix="prebook" cap={s?.prebook_cap} block={s?.prebook_block} label="Pre-book limit" />
      <CapField prefix="walkin" cap={s?.walkin_cap} block={s?.walkin_block} label={t("{Walk_in} limit")} />
      <CapField prefix="online" cap={s?.online_cap} block={s?.online_block} label="Online limit" />
      <Field label="Overrun prompt after (minutes past the end)"><TextInput name="overrun_minutes" type="number" min={0} max={240} defaultValue={s?.overrun_minutes ?? 15} className="figures w-24" /></Field>
    </>
  );
  const shiftFields = (s?: ShiftRow, date?: string) => (
    <>
      <Field label="Date"><DateBox aria-label="Date" name="date" defaultValue={s?.business_date ?? date ?? monday} required className="w-full" /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Start"><TextInput name="start" type="time" defaultValue={s ? hhmm(s.starts_at) : "09:00"} required className="figures" /></Field>
        <Field label="End"><TextInput name="end" type="time" defaultValue={s ? hhmm(s.ends_at) : "13:00"} required className="figures" /></Field>
      </div>
      <Field label={t("{Provider}")}><Select name="provider_id" options={providerOpts} value={s?.provider_id} /></Field>
      <Field label={t("{Counter_type.service}")}><Select name="counter_id" options={counterOpts} value={s?.counter_id} /></Field>
      <Field label={t("{Hall} that day")}><Select name="hall_id" options={hallOpts} value={s?.hall_id} blank={t("The {counter}'s default")} /></Field>
      {capFields(s)}
    </>
  );
  const patternFields = (p?: PatternRow) => (
    <>
      <Field label={t("{Provider}")}><Select name="provider_id" options={providerOpts} value={p?.provider_id} /></Field>
      <Field label="Day"><Select name="weekday" options={DAYS.map((d, i) => ({ id: String(i + 1), label: d }))} value={String(p?.weekday ?? 1)} /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Start"><TextInput name="start" type="time" defaultValue={p?.start_time.slice(0, 5) ?? "09:00"} required className="figures" /></Field>
        <Field label="End"><TextInput name="end" type="time" defaultValue={p?.end_time.slice(0, 5) ?? "13:00"} required className="figures" /></Field>
      </div>
      <Field label={t("{Counter_type.service}")}><Select name="counter_id" options={counterOpts} value={p?.counter_id} /></Field>
      <Field label={t("{Hall}")}><Select name="hall_id" options={hallOpts} value={p?.hall_id} blank={t("The {counter}'s default")} /></Field>
      {capFields(p ? { ...p.caps, overrun_minutes: p.overrun_minutes } : undefined)}
      <div className="grid grid-cols-2 gap-4">
        <Field label="From"><DateBox aria-label="From" name="valid_from" defaultValue={p?.valid_from ?? today} className="w-full" /></Field>
        <Field label="Until (optional)"><DateBox aria-label="Until (optional)" name="valid_to" defaultValue={p?.valid_to ?? ""} className="w-full" /></Field>
      </div>
      <p className="text-caption text-ink-3">{t("{Shift_plural} are made 12 weeks ahead and kept topped up every night. Closed dates are skipped. A {shift} you edit by hand stays as you set it.")}</p>
    </>
  );

  const noSetup = !here.length || !service.length;
  return { t, can, tz, today, monday, sunday, shifts, here, service, counterName, closed, patterns, time, hhmm, caps, saveShift, cancelShift, savePattern, deletePattern, messages, shiftFields, patternFields, noSetup };
}

const needLocation = (ctx: ShellContext) => <SettingsCard><EmptyNote>{createT(ctx.labels)("Choose a {location} in the top bar first.")}</EmptyNote></SettingsCard>;

/**
 * The week as a list of {shift_plural} with their limits (ux-spec §10.15). It was the Settings,
 * Shifts week grid; under v6 §8 daily data stays out of Settings, so it is the List view of
 * the {shift_plural} board (D-0158). Tap a {shift} to change its limits or cancel it.
 */
export async function ShiftWeekList({ ctx, week }: { ctx: ShellContext; week: string | null }) {
  const loc = ctx.currentLocation;
  if (!loc) return needLocation(ctx);
  const k = await shiftKit(ctx, loc, week);
  const { t, monday, today, here, closed, shifts, counterName, time, hhmm, caps, saveShift, cancelShift, shiftFields, noSetup } = k;
  const canEdit = k.can("shifts.manage");
  const days = DAYS.map((d, i) => ({ label: d, date: addDays(monday, i) }));
  return (
    <SettingsCard
      title={`Week of ${formatDayMonth(monday, ctx.clock.dateFormat)}`}
      description={t("Tap a {shift} to change or cancel it. Limits read pre-book / {walk_in} / online.")}
      actions={
        <div className="flex flex-wrap items-center gap-1">
          {canEdit && !noSetup ? <RecordSheet title={t("Add {shift}")} triggerLabel={t("Add {shift}")} triggerClass="qd-btn qd-btn--primary qd-btn--sm" locationId={loc.id} save={saveShift}>{shiftFields()}</RecordSheet> : null}
        </div>
      }
      flush
    >
      {noSetup ? (
        <EmptyNote>{t("Add a {counter_type.service} and a {provider} at this {location} first.")}</EmptyNote>
      ) : (
        <Table head={[t("{Provider}"), ...days.map((d) => `${d.label} ${formatDayMonth(d.date, ctx.clock.dateFormat)}`)]}>
          {here.map((p) => (
            <tr key={p.id} className="align-top">
              <Td className="whitespace-nowrap"><Primary>{p.name}</Primary></Td>
              {days.map((d) => (
                <Td key={d.date} className={`min-w-28 ${d.date === today ? "bg-brand-subtle/40" : ""}`}>
                  <div className="flex flex-col gap-1">
                    {closed.some((c) => c.date === d.date) ? <span className="text-caption text-ink-3">Closed</span> : null}
                    {shifts.filter((s) => s.provider_id === p.id && s.business_date === d.date).map((s) => (
                      <RecordSheet key={s.id} title={`${p.name} · ${d.label} ${formatDayMonth(d.date, ctx.clock.dateFormat)}`} id={s.id} locationId={loc.id} save={saveShift} remove={cancelShift} removeLabel={t("Cancel {shift}")} removeReason canEdit={canEdit}
                        triggerLabel={<>
                          <span className="figures block whitespace-nowrap font-semibold text-ink">{time(s.starts_at)}–{time(s.ends_at)}</span>
                          <span className="block text-caption text-ink-3">{nextDayNote({ start: hhmm(s.starts_at), end: hhmm(s.ends_at) }, loc.dayStartHour)}</span>
                          <span className="block whitespace-nowrap">{counterName.get(s.counter_id) ?? ""} · <span className="figures">{caps(s.prebook_cap, s.walkin_cap, s.online_cap)}</span></span>
                        </>}
                        triggerClass="w-full rounded-control border border-line bg-surface px-2 py-1 text-left text-caption text-ink-2 hover:border-line-strong hover:bg-hover">
                        {shiftFields(s)}
                      </RecordSheet>
                    ))}
                  </div>
                </Td>
              ))}
            </tr>
          ))}
        </Table>
      )}
    </SettingsCard>
  );
}

/** Shift Patterns (v6 §8.3, D-0156): each pattern makes one {shift} on its day, 12 weeks ahead. */
export async function ShiftPatternsSection({ ctx }: { ctx: ShellContext }) {
  const loc = ctx.currentLocation;
  const t = createT(ctx.labels);
  if (!loc) return <SettingsPage title={PATTERNS_NAME} description="">{needLocation(ctx)}</SettingsPage>;
  const k = await shiftKit(ctx, loc, null);
  const { here, patterns, counterName, caps, savePattern, deletePattern, patternFields, noSetup } = k;
  const canEdit = k.can("shift_patterns.manage");
  const canDelete = k.can("shift_patterns.delete");
  return (
    <SettingsPage title={PATTERNS_NAME} description={t("The weekly pattern of {shift_plural}. Each pattern makes one {shift} on its day, 12 weeks ahead, and keeps it topped up every night.")}
      scope={`${loc.name} · every change is audited`}
      actions={canEdit && !noSetup ? <RecordSheet title="Add pattern" triggerLabel="Add pattern" triggerClass="qd-btn qd-btn--primary" locationId={loc.id} save={savePattern}>{patternFields()}</RecordSheet> : null}>
      <SettingsCard title="Weekly patterns" flush>
        {noSetup ? <EmptyNote>{t("Add a {counter_type.service} and a {provider} at this {location} first.")}</EmptyNote> : (
          <Table head={[t("{Provider}"), "When", t("{Counter}"), "Limits", "From", ""]} empty={patterns.length ? undefined : "No patterns yet."}>
            {patterns.map((p) => (
              <tr key={p.id}>
                <Td><Primary>{here.find((x) => x.id === p.provider_id)?.name ?? "—"}</Primary></Td>
                <Td nowrap>{DAYS[p.weekday - 1]} <span className="figures text-ink-2">{p.start_time.slice(0, 5)}–{p.end_time.slice(0, 5)}{nextDayNote({ start: p.start_time, end: p.end_time }, loc.dayStartHour)}</span></Td>
                <Td className="text-ink-2">{counterName.get(p.counter_id) ?? "—"}</Td>
                <Td mono>{caps(p.caps.prebook_cap, p.caps.walkin_cap, p.caps.online_cap)}</Td>
                <Td mono>{formatPlainDate(p.valid_from, ctx.clock.dateFormat)}{p.valid_to ? ` to ${formatPlainDate(p.valid_to, ctx.clock.dateFormat)}` : ""}</Td>
                <Td><RowActions><RecordSheet title="Pattern" triggerLabel={canEdit ? "Edit" : "View"} id={p.id} locationId={loc.id} save={savePattern} remove={canDelete ? deletePattern : undefined} canEdit={canEdit}>{patternFields(p)}</RecordSheet></RowActions></Td>
              </tr>
            ))}
          </Table>
        )}
      </SettingsCard>
    </SettingsPage>
  );
}

/** Holidays (v6 §8.3, D-0156): days the {location} is shut. Patterns skip them. */
export async function HolidaysSection({ ctx }: { ctx: ShellContext }) {
  const loc = ctx.currentLocation;
  const t = createT(ctx.labels);
  if (!loc) return <SettingsPage title="Holidays" description="">{needLocation(ctx)}</SettingsPage>;
  const k = await shiftKit(ctx, loc, null);
  const { closed } = k;
  const canAdd = k.can("holidays.manage");
  const canReopen = k.can("holidays.delete");
  return (
    <SettingsPage title="Holidays" description={t("Days this {location} is shut. Patterns skip them; {shift_plural} already made on them are removed.")}
      scope={`${loc.name} · every change is audited`}>
      {canAdd ? <SettingsCard title="Close a date"><ClosedDateForm locationId={loc.id} closed label="Close a date" /></SettingsCard> : null}
      <SettingsCard title="Closed dates ahead" actions={<span className="text-caption text-ink-3">{closed.length ? `${closed.length} ahead` : "None ahead"}</span>} flush>
        <Table head={["Date", "Reason", ""]} empty={closed.length ? undefined : "No closed dates ahead."}>
          {closed.map((c) => (
            <tr key={c.date}>
              <Td mono>{formatBusinessDate(c.date, ctx.clock.dateFormat, true)}</Td>
              <Td className="text-ink-2">{c.reason || "—"}</Td>
              <Td><RowActions>{canReopen ? <ClosedDateForm locationId={loc.id} date={c.date} closed={false} label="Reopen" /> : null}</RowActions></Td>
            </tr>
          ))}
        </Table>
      </SettingsCard>
    </SettingsPage>
  );
}
