import Link from "next/link";
import { deleteRecordAction, saveRecordAction } from "@/app/actions/setup";
import type { ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { ERROR_MESSAGES } from "@/lib/server/errors";
import { listClosedDates, listCounters, listHalls, listPatterns, listProviders, listShifts, type PatternRow, type ShiftRow } from "@/lib/server/setup-queries";
import { sampleShiftSheet } from "@/lib/shifts/sheet";
import { Field, TextInput } from "@/components/ui/field";
import { Table, Td } from "@/components/ui/panel";
import { EmptyNote, OptionalCard, Primary, RowActions, SettingsCard, SettingsPage } from "./layout";
import { CapField, Select } from "./fields";
import { RecordSheet } from "./record-sheet";
import { ClosedDateForm, CopyLastWeek, UploadShifts } from "./setup-client";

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

/** Settings, Shifts (ux-spec §10.15): a week grid, Copy last week, Upload sheet, Patterns and closed dates. */
export async function ShiftsSection({ ctx, week }: { ctx: ShellContext; week: string | null }) {
  const loc = ctx.currentLocation;
  const t = createT(ctx.labels);
  if (!loc) return <SettingsCard><EmptyNote>{t("Choose a {location} in the top bar first.")}</EmptyNote></SettingsCard>;
  const tz = loc.timeZone ?? ctx.clock.timeZone;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  const monday = mondayOf(week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? week : today);
  const sunday = addDays(monday, 6);
  const canEdit = ctx.user.isSuperAdmin || ctx.permissions.has("shifts.manage");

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
      <Field label="Date"><TextInput name="date" type="date" defaultValue={s?.business_date ?? date ?? monday} required className="figures" /></Field>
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
        <Field label="From"><TextInput name="valid_from" type="date" defaultValue={p?.valid_from ?? today} className="figures" /></Field>
        <Field label="Until (optional)"><TextInput name="valid_to" type="date" defaultValue={p?.valid_to ?? ""} className="figures" /></Field>
      </div>
      <p className="text-caption text-ink-3">{t("{Shift_plural} are made 12 weeks ahead and kept topped up every night. Closed dates are skipped. A {shift} you edit by hand stays as you set it.")}</p>
    </>
  );

  const days = DAYS.map((d, i) => ({ label: d, date: addDays(monday, i) }));
  const dayLabel = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const noSetup = !here.length || !service.length;

  return (
    <SettingsPage
      title={t("{Shift_plural}")}
      description={t("Who works at which {counter_type.service} and when, with the {booking} limits for each {shift}.")}
      scope={`${loc.name} · every change is audited`}
      actions={canEdit && !noSetup ? (
        <>
          <CopyLastWeek locationId={loc.id} week={monday} labels={{ button: "Copy last week" }} />
          <UploadShifts locationId={loc.id} messages={messages} sample={sampleShiftSheet(monday, service.map((c) => c.name), here.map((x) => x.name))} />
          <a href="#patterns" className="qd-btn qd-btn--secondary">Patterns</a>
          <RecordSheet title={t("Add {shift}")} triggerLabel={t("Add {shift}")} triggerClass="qd-btn qd-btn--primary" locationId={loc.id} save={saveShift}>{shiftFields()}</RecordSheet>
        </>
      ) : null}
    >
      <SettingsCard
        title={`Week of ${dayLabel(monday)}`}
        description={t("Tap a {shift} to change or cancel it. Limits read pre-book / {walk_in} / online.")}
        actions={
          <div className="flex items-center gap-1">
            <Link className="qd-btn qd-btn--ghost qd-btn--sm" href={`?week=${addDays(monday, -7)}`} aria-label="Previous week">← Previous</Link>
            <Link className="qd-btn qd-btn--secondary qd-btn--sm" href="?">This week</Link>
            <Link className="qd-btn qd-btn--ghost qd-btn--sm" href={`?week=${addDays(monday, 7)}`} aria-label="Next week">Next →</Link>
          </div>
        }
        flush
      >
        {noSetup ? (
          <EmptyNote>{t("Add a {counter_type.service} and a {provider} at this {location} first.")}</EmptyNote>
        ) : (
          <Table head={[t("{Provider}"), ...days.map((d) => `${d.label} ${dayLabel(d.date)}`)]}>
            {here.map((p) => (
              <tr key={p.id} className="align-top">
                <Td className="whitespace-nowrap"><Primary>{p.name}</Primary></Td>
                {days.map((d) => (
                  <Td key={d.date} className={`min-w-28 ${d.date === today ? "bg-brand-subtle/40" : ""}`}>
                    <div className="flex flex-col gap-1">
                      {closed.some((c) => c.date === d.date) ? <span className="text-caption text-ink-4">Closed</span> : null}
                      {shifts.filter((s) => s.provider_id === p.id && s.business_date === d.date).map((s) => (
                        <RecordSheet key={s.id} title={`${p.name} · ${d.label} ${dayLabel(d.date)}`} id={s.id} locationId={loc.id} save={saveShift} remove={cancelShift} removeLabel={t("Cancel {shift}")} removeReason canEdit={canEdit}
                          triggerLabel={<>
                            <span className="figures block whitespace-nowrap font-semibold text-ink">{time(s.starts_at)}–{time(s.ends_at)}</span>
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

      <SettingsCard id="patterns" title="Weekly patterns" description={t("Each pattern makes one {shift} on its day, 12 weeks ahead")}
        actions={canEdit && !noSetup ? <RecordSheet title="Add pattern" triggerLabel="Add pattern" triggerClass="qd-btn qd-btn--secondary qd-btn--sm" locationId={loc.id} save={savePattern}>{patternFields()}</RecordSheet> : null}
        flush>
        <Table head={[t("{Provider}"), "When", t("{Counter}"), "Limits", "From", ""]} empty={patterns.length ? undefined : "No patterns yet."}>
          {patterns.map((p) => (
            <tr key={p.id}>
              <Td><Primary>{here.find((x) => x.id === p.provider_id)?.name ?? "—"}</Primary></Td>
              <Td nowrap>{DAYS[p.weekday - 1]} <span className="figures text-ink-2">{p.start_time.slice(0, 5)}–{p.end_time.slice(0, 5)}</span></Td>
              <Td className="text-ink-2">{counterName.get(p.counter_id) ?? "—"}</Td>
              <Td mono>{caps(p.caps.prebook_cap, p.caps.walkin_cap, p.caps.online_cap)}</Td>
              <Td mono>{p.valid_from}{p.valid_to ? ` to ${p.valid_to}` : ""}</Td>
              <Td><RowActions><RecordSheet title="Pattern" triggerLabel="Edit" id={p.id} locationId={loc.id} save={savePattern} remove={deletePattern} canEdit={canEdit}>{patternFields(p)}</RecordSheet></RowActions></Td>
            </tr>
          ))}
        </Table>
      </SettingsCard>

      <OptionalCard title="Closed dates" badge={closed.length ? `${closed.length} ahead` : "None ahead"} description={t("Days this {location} is shut. Patterns skip them; {shift_plural} already made on them are removed.")} flush>
        {canEdit ? <div className="border-b border-line px-4 py-3"><ClosedDateForm locationId={loc.id} closed label="Close a date" /></div> : null}
        <Table head={["Date", "Reason", ""]} empty={closed.length ? undefined : "No closed dates ahead."}>
          {closed.map((c) => (
            <tr key={c.date}>
              <Td mono>{c.date}</Td>
              <Td className="text-ink-2">{c.reason || "—"}</Td>
              <Td><RowActions>{canEdit ? <ClosedDateForm locationId={loc.id} date={c.date} closed={false} label="Reopen" /> : null}</RowActions></Td>
            </tr>
          ))}
        </Table>
      </OptionalCard>
    </SettingsPage>
  );
}
