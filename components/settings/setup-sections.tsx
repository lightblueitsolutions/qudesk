import { Plus } from "lucide-react";
import { deleteRecordAction, saveRecordAction, savePipelineAction, deletePipelineAction } from "@/lib/setup/actions";
import { InactiveMasters } from "./inactive-masters";
import type { ShellContext } from "@/lib/context/types";
import { createT, type T } from "@/lib/labels/format";
import { linkedPeople, listLocations, storedSettings } from "@/lib/admin/data";
import {
  counterHalls, counterStaff, listBookingLinks, listCounters, listDisplays, listVoiceClips, listHalls, listPipelines, listProviders, listTags, locationUsers, userHalls,
} from "@/lib/setup/data";
import { rpc } from "@/lib/server/rpc";
import { allRows } from "@/lib/supabase/all-rows";
import { supabaseServer } from "@/lib/supabase/server";
import { Field, TextInput } from "@/components/ui/field";
import { Badge, Table, Td } from "@/components/ui/panel";
import { EmptyNote, OptionalCard, Primary, RowActions, SettingsCard, SettingsPage, Steps } from "./layout";
import { PlanRoom } from "./plan-room";
import { peopleAbove, seesAllLocations } from "@/lib/admin/data";
import { appliesText } from "@/lib/settings/applies";
import { AppliesTo } from "./applies-to";
import { ACTIVE_OR_NOT, ListSearch } from "./list-search";
import { CheckList, Select, SettingToggle, Toggle } from "./fields";
import { recordSettings } from "@/lib/setup/record-settings";
import { SLIP_SWITCHES, slipFieldsOf } from "@/lib/print/slip-fields";
import { CopyLink, PairDisplay } from "./setup-client";
import { DisplayPreview, VoiceClips, VoiceTest } from "./display-tools";
import { RecordSheet } from "./record-sheet";
import { addBookingLinkAction, endOldBookingCodeAction, renewBookingLinkAction } from "@/lib/booking-link/manage-actions";
import { currentRobotCheck } from "@/lib/booking-link/robot-check";
import { expiryBounds, linkExpiry } from "@/lib/booking/link-expiry";
import { requestTime } from "@/lib/server/now";
import { formatPlainDate } from "@/lib/time/clock";
import { DateBox } from "@/components/ui/date-box";

/**
 * Settings list sections for branch setup (ux-spec §10.15): a table of records with an
 * Edit side sheet per row and an Add button. Each save goes through its own database
 * function (phase 2).
 */

const COUNTER_TYPES = ["front_desk", "service", "touchpoint", "pipeline"] as const;
const typeWord = (t: T, type: string) => t.word(`counter_type.${type}` as Parameters<T["word"]>[0]);
const scopeNote = (ctx: ShellContext) => (ctx.currentLocation ? `${ctx.currentLocation.name} · every change is audited` : "Every change is audited");
// D-0129: the organisation name shows only in the top-bar selector.
const ORG_NOTE = "Every change is audited";
const ADD = "qd-btn qd-btn--primary";
const can = (ctx: ShellContext, k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);

function NoLocation({ ctx }: { ctx: ShellContext }) {
  const t = createT(ctx.labels);
  return <SettingsCard><EmptyNote>{t("Choose a {location} in the top bar first.")}</EmptyNote></SettingsCard>;
}

// ---------------------------------------------------------------- halls

export async function HallsSection({ ctx }: { ctx: ShellContext }) {
  const loc = ctx.currentLocation;
  if (!loc) return <NoLocation ctx={ctx} />;
  const t = createT(ctx.labels);
  const editOps = can(ctx, "users.manage");
  const [halls, counters, displays, users, byUser] = await Promise.all([listHalls(loc.id), listCounters(loc.id), listDisplays(loc.id), locationUsers(loc.id), userHalls()]);
  const fixed = editOps ? [...await peopleAbove(users.map((u) => u.id))] : [];
  const hallName = (h: { name: string | null }) => h.name ?? t.word("hall");
  const userOpts = users.map((u) => ({ id: u.id, label: u.full_name }));
  const opsOf = (hallId: string) => users.filter((u) => (byUser.get(u.id) ?? []).includes(hallId));
  const save = saveRecordAction.bind(null, "hall");
  const remove = deleteRecordAction.bind(null, "hall");
  const fields = (h?: { id: string; name: string | null; seats: number }) => (
    <>
      <Field label="Name" help={t("Also the name of its {queue_operator} desk under Workspaces. Leave blank to use the word \"{hall}\".")}><TextInput name="name" defaultValue={h?.name ?? ""} maxLength={60} /></Field>
      <Field label="Seats"><TextInput name="seats" type="number" min={1} max={2000} defaultValue={h?.seats ?? 30} required className="figures" /></Field>
      {editOps ? (
        <Field label={t("{Queue_operator_plural}")} help={t("Who may call {person_plural} into this {hall} from its desk. None ticked means everyone at this {location} who can call. A person ticked here sees only the {hall_plural} they are ticked for.")}>
          <CheckList name="operator_ids" options={userOpts} checked={h ? opsOf(h.id).map((u) => u.id) : []} fixed={fixed} fixedNote={FIXED_NOTE} empty={t("No {user_plural} at this {location} yet.")} />
        </Field>
      ) : null}
    </>
  );
  return (
    <SettingsPage title={t("{Hall_plural}")} description={t("Where {person_plural} sit and wait. Each {counter} calls into one {hall}.")} scope={scopeNote(ctx)}
      actions={<RecordSheet title={t("Add {hall}")} triggerLabel={<><Plus size={16} aria-hidden />{t("Add {hall}")}</>} triggerClass={ADD} locationId={loc.id} save={save}>{fields()}</RecordSheet>}>
      <SettingsCard flush>
      <Table head={["Name", "Seats", t("{Counter_plural}"), t("{Queue_operator_plural}"), "TVs", ""]} empty={halls.length ? undefined : t("No {hall_plural} yet.")}>
        {halls.map((h) => {
          const cs = counters.filter((c) => c.default_hall_id === h.id);
          const tvs = displays.rows.filter((d) => (displays.counters.get(d.id) ?? []).some((cid) => cs.some((c) => c.id === cid)));
          return (
            <tr key={h.id}>
              <Td><span className="flex items-center gap-2"><Primary>{hallName(h)}</Primary>{h.is_default ? <Badge>Default</Badge> : null}</span></Td>
              <Td mono>{h.seats}</Td>
              <Td className="text-ink-2">{cs.map((c) => c.name).join(", ") || "—"}</Td>
              <Td className="text-ink-2">{opsOf(h.id).map((u) => u.full_name).join(", ") || "Everyone"}</Td>
              <Td className="text-ink-2">{tvs.map((d) => d.name).join(", ") || "—"}</Td>
              <Td><RowActions>
                <RecordSheet title={hallName(h)} triggerLabel="Edit" id={h.id} locationId={loc.id} save={save} master="hall" remove={h.is_default ? undefined : remove}>{fields(h)}</RecordSheet>
              </RowActions></Td>
            </tr>
          );
        })}
      </Table>
      <InactiveMasters ctx={ctx} kind="hall" locationId={loc.id} fallbackName={t.word("hall")} />
      </SettingsCard>
    </SettingsPage>
  );
}

// ---------------------------------------------------------------- counters

/** Why some names cannot be ticked or unticked (D-0284). */
const FIXED_NOTE = "Names in grey have rights you do not have, so only a Super Admin can change them.";

export async function CountersSection({ ctx }: { ctx: ShellContext }) {
  const loc = ctx.currentLocation;
  if (!loc) return <NoLocation ctx={ctx} />;
  const t = createT(ctx.labels);
  const [halls, counters, staff, users, displays, deskHalls] = await Promise.all([listHalls(loc.id), listCounters(loc.id), counterStaff(), locationUsers(loc.id), listDisplays(loc.id), counterHalls()]);
  const [own, above] = await Promise.all([recordSettings("counter", counters.map((c) => c.id)), peopleAbove(users.map((u) => u.id))]);
  const fixed = [...above];
  const hallOpts = halls.map((h) => ({ id: h.id, label: h.name ?? t.word("hall") }));
  const userOpts = users.map((u) => ({ id: u.id, label: u.full_name }));
  const userName = new Map(users.map((u) => [u.id, u.full_name]));
  const save = saveRecordAction.bind(null, "counter");
  const remove = deleteRecordAction.bind(null, "counter");
  const CALL_BY = { both: "Both", provider: t("{Provider} only"), operator: t("{Queue_operator} only") } as const;
  const fields = (c?: (typeof counters)[number]) => (
    <>
      <Field label="Name"><TextInput name="name" defaultValue={c?.name ?? ""} required maxLength={60} placeholder={t("{Counter} {n}", { n: (counters.at(-1)?.number ?? 0) + 1 })} /></Field>
      <Field label="Type" help={c ? "The type cannot change after it is created." : undefined}>
        {c ? <TextInput defaultValue={typeWord(t, c.type)} disabled /> : <Select name="type" options={COUNTER_TYPES.map((k) => ({ id: k, label: typeWord(t, k) }))} value="service" />}
      </Field>
      <Field label="Number" help={t("Used when the voice has no recorded name for this {counter}.")}><TextInput name="number" type="number" min={1} max={999} defaultValue={c?.number ?? ""} className="figures" /></Field>
      <Field label={t("Default {hall}")} help={t("Pick none if {person_plural} don't sit and wait for this {counter}.")}>
        <Select name="default_hall_id" options={hallOpts} blank={t("No {hall}")} value={c ? c.default_hall_id : ""} />
      </Field>
      {!c || c.type === "service" ? (
        <Field label="Who can call" help={t("Applies to {counter_type.service_plural}.")}>
          <Select name="call_by" options={Object.entries(CALL_BY).map(([id, label]) => ({ id, label }))} value={c?.call_by ?? "both"} />
        </Field>
      ) : null}
      {!c || c.type === "front_desk" ? (
        <Field label={t("{Hall_plural} this desk runs")} help={t("For a {counter_type.front_desk}: whoever works here is the {queue_operator} for these, with a tab for each on the desk.")}>
          <CheckList name="desk_hall_ids" options={hallOpts} checked={c ? deskHalls.get(c.id) ?? [] : []} empty={t("No {hall_plural} yet.")} />
        </Field>
      ) : null}
      {c?.type === "touchpoint" ? (
        <Field label={t("What this {counter_type.touchpoint} may do")}>
          <SettingToggle name="touchpoint.can_book" on={own.get(c.id)?.["touchpoint.can_book"] !== false} label={t("Book a {token} for another day")} />
          <SettingToggle name="counters.reprint_allowed" on={own.get(c.id)?.["counters.reprint_allowed"] === true} label={t("Print a {token} again")} />
        </Field>
      ) : null}
      {c?.type === "pipeline" ? (
        <Field label={t("When someone looks up a {token} here")}>
          <SettingToggle name="pipeline.entry_sees_trail" on={own.get(c.id)?.["pipeline.entry_sees_trail"] !== false} label={t("Show where the {person} has been today")} />
          <SettingToggle name="pipeline.entry_sees_last_visits" on={own.get(c.id)?.["pipeline.entry_sees_last_visits"] !== false} label={t("Show their last {visit_plural} and the {provider} they saw")} />
        </Field>
      ) : null}
      {c?.type === "front_desk" ? (
        <Field label="Printing"><SettingToggle name="counters.auto_print" on={own.get(c.id)?.["counters.auto_print"] !== false} label={t("Print the {token} by itself after check-in")} /></Field>
      ) : null}
      <Field label="Who may work here" help={t("None on means everyone at this {location}.")}>
        <CheckList name="user_ids" options={userOpts} checked={c ? staff.get(c.id) ?? [] : []} fixed={fixed} fixedNote={FIXED_NOTE} empty={t("No {user_plural} at this {location} yet.")} />
      </Field>
    </>
  );
  return (
    <SettingsPage title={t("{Counter_plural}")} description={t("The desks and stops at this {location}: who works at each and which TV shows it.")} scope={scopeNote(ctx)}
      actions={<RecordSheet title={t("Add {counter}")} triggerLabel={<><Plus size={16} aria-hidden />{t("Add {counter}")}</>} triggerClass={ADD} locationId={loc.id} save={save}>{fields()}</RecordSheet>}>
      <PlanRoom ctx={ctx} kind="counters" />
      <SettingsCard flush>
      <Table head={["Name", t("{Hall}"), "Who may work here", t("{Counter_type.display}"), ""]} empty={counters.length ? undefined : t("No {counter_plural} yet.")}>
        {counters.map((c) => {
          const people = staff.get(c.id) ?? [];
          const tv = displays.rows.find((d) => (displays.counters.get(d.id) ?? []).includes(c.id));
          return (
            <tr key={c.id}>
              <Td>
                <Primary sub={<>{typeWord(t, c.type)} · <span className="figures">#{c.number}</span>{c.type === "service" ? <> · {t("Calls: {who}", { who: CALL_BY[c.call_by as keyof typeof CALL_BY] })}</> : null}</>}>{c.name}</Primary>
              </Td>
              <Td className="text-ink-2">{c.type === "front_desk" && (deskHalls.get(c.id) ?? []).length
                ? (deskHalls.get(c.id) ?? []).map((h) => hallOpts.find((x) => x.id === h)?.label).filter(Boolean).join(", ")
                : hallOpts.find((h) => h.id === c.default_hall_id)?.label ?? "—"}</Td>
              <Td className="text-ink-2">{people.length ? people.map((u) => userName.get(u)).filter(Boolean).join(", ") : "Everyone"}</Td>
              <Td className="text-ink-2">{tv?.name ?? "—"}</Td>
              <Td><RowActions><RecordSheet title={c.name} triggerLabel="Edit" id={c.id} locationId={loc.id} save={save} master="counter" remove={remove}>{fields(c)}</RecordSheet></RowActions></Td>
            </tr>
          );
        })}
      </Table>
      <InactiveMasters ctx={ctx} kind="counter" locationId={loc.id} />
      </SettingsCard>
    </SettingsPage>
  );
}

// ---------------------------------------------------------------- pipelines

/** What stands on the {pickup_slip} of one {counter_type.pipeline} (05 #61 to #63). */
function SlipFields({ t, own }: { t: T; own: Record<string, unknown> }) {
  const on = slipFieldsOf(own["print.slip_template"]);
  const text = typeof own["print.slip_instructions"] === "string" ? own["print.slip_instructions"] : "";
  const words = { pipeline: t("Name of the {counter_type.pipeline}"), name: t("Name of the {person}"), received: "Time it was received", ready: t("Time it was {ready}") };
  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="qd-label mb-1">{t("On the {pickup_slip}")}</legend>
        <input type="hidden" name="was:print.slip_template" value={JSON.stringify(on)} />
        {SLIP_SWITCHES.map((k) => <Toggle key={k} name={`print.slip_template.${k}`} checked={on[k]} label={words[k]} />)}
        <SettingToggle name="print.slip_shows_stage_durations" on={own["print.slip_shows_stage_durations"] !== false} label="How long it took" />
        <span className="qd-help">{t("The {token} number always prints.")}</span>
      </fieldset>
      <Field label={t("Text under the {pickup_slip} (optional)")}>
        <input type="hidden" name="was:print.slip_instructions" value={JSON.stringify(text)} />
        <textarea name="print.slip_instructions" defaultValue={text} maxLength={300} rows={3} className="qd-input" />
      </Field>
    </>
  );
}

export async function PipelinesSection({ ctx }: { ctx: ShellContext }) {
  const loc = ctx.currentLocation;
  if (!loc) return <NoLocation ctx={ctx} />;
  const t = createT(ctx.labels);
  const [{ rows, stages, entry }, counters] = await Promise.all([listPipelines(loc.id), listCounters(loc.id)]);
  const stored = await recordSettings("pipeline", rows.map((r) => r.id));
  const mayPrint = can(ctx, "templates.manage");
  const readyMinutes = (id: string) => Number(stored.get(id)?.["pipeline.ready_on_tv_minutes"] ?? 3);
  const counterOpts = counters.map((c) => ({ id: c.id, label: `${c.name} · ${typeWord(t, c.type)}` }));
  const counterName = new Map(counters.map((c) => [c.id, c.name]));
  const fields = (p?: (typeof rows)[number]) => {
    const own = p ? stages.filter((s) => s.pipeline_id === p.id) : [];
    return (
      <>
        <Field label="Name"><TextInput name="name" defaultValue={p?.name ?? ""} required maxLength={60} /></Field>
        <Field label="Capacity (optional)" help={t("Most open {order_plural} before a warning. It never blocks.")}><TextInput name="capacity" type="number" min={1} max={9999} defaultValue={p?.capacity ?? ""} className="figures" /></Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="qd-label mb-1">{t("Stages, first to last (2 to 5; the last one is {ready})")}</legend>
          {[1, 2, 3, 4, 5].map((i) => {
            const s = own.find((x) => x.position === i);
            return (
              <div key={i} className="grid grid-cols-[1.5rem_1fr_1fr] items-center gap-2">
                <span className="figures text-caption text-ink-3">{i}</span>
                <input name={`stage_${i}_name`} defaultValue={s?.name ?? ""} maxLength={40} className="qd-input" aria-label={`Stage ${i} name`} />
                <select name={`stage_${i}_cid`} defaultValue={s?.counter_id ?? ""} className="qd-select" aria-label={t("Stage {n}: {counter}", { n: i })}>
                  <option value="">{t("No {counter}")}</option>
                  {counterOpts.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
              </div>
            );
          })}
        </fieldset>
        <Field label={t("Entry {counter_plural}")} help={t("The {counter_plural} that may send a {visit} in.")}>
          <CheckList name="entry_counter_ids" options={counterOpts} checked={p ? entry.get(p.id) ?? [] : []} empty={t("Add {counter_plural} first.")} />
        </Field>
        {p ? (
          <Field label={t("Minutes that {ready} stays on the TV")} help="1 to 60.">
            <input type="hidden" name="was:pipeline.ready_on_tv_minutes" value={readyMinutes(p.id)} />
            <TextInput name="pipeline.ready_on_tv_minutes" type="number" min={1} max={60} required defaultValue={readyMinutes(p.id)} className="figures w-20" />
          </Field>
        ) : null}
        {p && mayPrint ? <SlipFields t={t} own={stored.get(p.id) ?? {}} /> : null}
        <p className="text-caption text-ink-3">{t("Changing the stages starts a new version. Earlier {order_plural} keep their stage names.")}</p>
      </>
    );
  };
  return (
    <SettingsPage title={t("{Counter_type.pipeline_plural}")} description={t("Jobs that move through 2 to 5 named stages until {ready}.")} scope={scopeNote(ctx)}
      actions={<RecordSheet title={t("Add {counter_type.pipeline}")} triggerLabel={<><Plus size={16} aria-hidden />{t("Add {counter_type.pipeline}")}</>} triggerClass={ADD} locationId={loc.id} save={savePipelineAction}>{fields()}</RecordSheet>}>
      <SettingsCard flush>
      <Table head={["Name", "Stages", t("Entry {counter_plural}"), "Capacity", ""]} empty={rows.length ? undefined : t("No {counter_type.pipeline_plural} yet.")}>
        {rows.map((p) => (
          <tr key={p.id}>
            <Td><Primary sub={<span className="figures">Version {p.current_version}</span>}>{p.name}</Primary></Td>
            <Td>
              <span className="flex flex-wrap items-center gap-1">
                {stages.filter((s) => s.pipeline_id === p.id).map((s, i) => (
                  <span key={s.position} className="inline-flex items-center gap-1 text-small">
                    {i > 0 ? <span aria-hidden className="text-ink-4">→</span> : null}
                    <span className="whitespace-nowrap rounded-control bg-sunken px-2 py-0.5 text-ink-2">{s.name}</span>
                  </span>
                ))}
              </span>
            </Td>
            <Td className="text-ink-2">{(entry.get(p.id) ?? []).map((c) => counterName.get(c)).filter(Boolean).join(", ") || "—"}</Td>
            <Td mono>{p.capacity ?? "—"}</Td>
            <Td><RowActions><RecordSheet title={p.name} triggerLabel="Edit" id={p.id} locationId={loc.id} save={savePipelineAction} master="pipeline" remove={deletePipelineAction}>{fields(p)}</RecordSheet></RowActions></Td>
          </tr>
        ))}
      </Table>
      <InactiveMasters ctx={ctx} kind="pipeline" locationId={loc.id} />
      </SettingsCard>
    </SettingsPage>
  );
}

// ---------------------------------------------------------------- providers

export async function ProvidersSection({ ctx }: { ctx: ShellContext }) {
  const t = createT(ctx.labels);
  const db = await supabaseServer();
  const [{ rows, locations: provLocs }, locations, linked, users] = await Promise.all([
    listProviders(), listLocations(), linkedPeople(),
    allRows<{ id: string; full_name: string }>((a, b) => db.from("users").select("id, full_name").neq("status", "deactivated").order("full_name").order("id").range(a, b)),
  ]);
  const own = await recordSettings("provider", rows.map((p) => p.id));
  const userOpts = users.map((u) => ({ id: u.id, label: u.full_name }));
  // The {user} a {provider} is linked to keeps their name and their place, also when the list no longer shows them (D-0292).
  const linkedName = new Map<string, string>([...linked.map((x) => [x.id, x.name] as const), ...userOpts.map((x) => [x.id, x.label] as const)]);
  const optsFor = (id?: string | null) => (id && !userOpts.some((o) => o.id === id) ? [{ id, label: linkedName.get(id) ?? t("Someone you cannot see") }, ...userOpts] : userOpts);
  const locOpts = locations.map((l) => ({ id: l.id, label: `${l.location_code} · ${l.name}` }));
  const locCode = new Map(locations.map((l) => [l.id, l.location_code]));
  const save = saveRecordAction.bind(null, "provider");
  const remove = deleteRecordAction.bind(null, "provider");
  const fields = (p?: (typeof rows)[number]) => (
    <>
      <Field label="Name"><TextInput name="name" defaultValue={p?.name ?? ""} required maxLength={80} /></Field>
      <Field label={t("Target {service_time} (minutes)")}><TextInput name="target_minutes" type="number" min={1} max={240} defaultValue={p?.target_minutes ?? 10} className="figures" /></Field>
      <Field label={t("{Token} prefix (optional)")} help={t("One letter shown before this {provider}'s {token} numbers. D and P are kept for direct and pickup {token_plural}.")}>
        <TextInput name="display_prefix" defaultValue={p?.display_prefix ?? ""} maxLength={1} pattern="[A-Za-z]?" className="figures w-16" />
      </Field>
      <Field label={t("Linked {user}")} help={t("Link a sign-in if this {provider} will use the {provider} screen.")}><Select name="user_id" options={optsFor(p?.user_id)} value={p?.user_id} blank="None" /></Field>
      {p ? (
        <Field label={t("On the {provider} screen")}>
          <SettingToggle name="provider.show_other_waiting" on={own.get(p.id)?.["provider.show_other_waiting"] === true} label={t("Show how many wait for the other {provider_plural} of the same {hall}")} />
        </Field>
      ) : null}
      <Field label={t("{Location_plural}")}><CheckList name="location_ids" options={locOpts} checked={p ? provLocs.get(p.id) ?? [] : ctx.currentLocation ? [ctx.currentLocation.id] : []} /></Field>
    </>
  );
  return (
    <SettingsPage title={t("{Provider_plural}")} description={t("The people {person_plural} come to see, with a target {service_time} for each.")} scope={ORG_NOTE}
      actions={<RecordSheet title={t("Add {provider}")} triggerLabel={<><Plus size={16} aria-hidden />{t("Add {provider}")}</>} triggerClass={ADD} save={save}>{fields()}</RecordSheet>}>
      <SettingsCard flush>
      <Table head={["Name", "Target", "Prefix", t("{Location_plural}"), t("Linked {user}"), ""]} empty={rows.length ? undefined : t("No {provider_plural} yet.")}>
        {rows.map((p) => (
          <tr key={p.id}>
            <Td><Primary>{p.name}</Primary></Td>
            <Td mono>{p.target_minutes} min</Td>
            <Td mono>{p.display_prefix ?? "—"}</Td>
            <Td mono>{(provLocs.get(p.id) ?? []).map((l) => locCode.get(l)).filter(Boolean).join(", ") || "—"}</Td>
            <Td className="text-ink-2">{p.user_id ? linkedName.get(p.user_id) ?? t("Someone you cannot see") : "—"}</Td>
            <Td><RowActions><RecordSheet title={p.name} triggerLabel="Edit" id={p.id} save={save} master="provider" remove={remove}>{fields(p)}</RecordSheet></RowActions></Td>
          </tr>
        ))}
      </Table>
      <InactiveMasters ctx={ctx} kind="provider" />
      </SettingsCard>
    </SettingsPage>
  );
}

// ---------------------------------------------------------------- displays

const LAYOUTS = { calls_next_five: "Current calls and the next five", columns_per_counter: "Two {counter_plural} side by side", calls_only: "Current calls only", pipeline_board: "{Counter_type.pipeline} board" } as const;

export async function DisplaysSection({ ctx, checkedAt }: { ctx: ShellContext; checkedAt: number }) {
  const loc = ctx.currentLocation;
  if (!loc) return <NoLocation ctx={ctx} />;
  const t = createT(ctx.labels);
  const [{ rows, counters: bound }, counters, clips, stored] = await Promise.all([listDisplays(loc.id), listCounters(loc.id), listVoiceClips(), storedSettings()]);
  const own = await recordSettings("display", rows.map((d) => d.id));
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const LANGS: Record<string, string> = { en: "English", ml: "Malayalam" };
  const voiceWords = (d: (typeof rows)[number]) => (d.voice_languages?.length ? d.voice_languages : visitorLangs).map((l) => LANGS[l] ?? l).join(", ");
  const clipKeys = [
    { id: "phrase/token_number", label: t("\"{Token} number\"") }, { id: "phrase/please_go_to", label: "\"please go to\"" },
    { id: "phrase/recall", label: "\"Recall\"" }, { id: "phrase/counter", label: t("\"{Counter}\" (before a number)") },
    ...["d", "p"].map((x) => ({ id: `letter/${x}`, label: `Letter ${x.toUpperCase()}` })),
  ];
  const counterOpts = counters.map((c) => ({ id: c.id, label: c.name }));
  const counterName = new Map(counters.map((c) => [c.id, c.name]));
  // The organisation's visitor languages: what a display with no languages ticked speaks.
  const langSetting = stored.find((v) => v.key === "languages.visitor" && v.level === "organisation")?.value;
  const visitorLangs = Array.isArray(langSetting) && langSetting.length ? langSetting.map(String) : ["en"];
  const tenantClips = clips.map((c) => ({ language: c.language, key: c.clip_key, path: c.storage_path }));
  const firstCounter = (displayId: string) => {
    const c = counters.filter((x) => (bound.get(displayId) ?? []).includes(x.id)).sort((a, b) => a.number - b.number)[0];
    return c ? { id: c.id, number: c.number } : null;
  };
  const save = saveRecordAction.bind(null, "display");
  const remove = deleteRecordAction.bind(null, "display");
  const layoutWord = (k: string) => t(LAYOUTS[k as keyof typeof LAYOUTS] ?? k);
  const status = (d: (typeof rows)[number], now: number) => {
    if (!d.paired_at) return <Badge>Not paired</Badge>;
    const age = d.last_heartbeat_at ? (now - new Date(d.last_heartbeat_at).getTime()) / 60000 : Infinity;
    if (age <= 5) return <Badge tone="ok">Online</Badge>;
    return <Badge tone="bad">{Number.isFinite(age) ? `Offline ${Math.round(age)} min` : "Waiting for the TV"}</Badge>;
  };
  const fields = (d?: (typeof rows)[number]) => (
    <>
      <Field label="Name"><TextInput name="name" defaultValue={d?.name ?? ""} required maxLength={60} /></Field>
      <Field label="Layout"><Select name="layout" options={Object.keys(LAYOUTS).map((k) => ({ id: k, label: layoutWord(k) }))} value={d?.layout ?? "calls_next_five"} /></Field>
      <Field label="What the TV shows" help={t("Phones and internal {tag_plural} never reach a TV.")}>
        <Select name="privacy" options={[{ id: "tokens_only", label: t("{Token} numbers only") }, { id: "masked_names", label: "Numbers and masked names (first 3 letters)" }]} value={d?.privacy ?? "tokens_only"} />
      </Field>
      <Field label="Announcement line" help="Optional. One line along the bottom of the TV, up to 140 characters. Leave empty for none.">
        <TextInput name="announcement" defaultValue={d?.announcement ?? ""} maxLength={140} />
      </Field>
      <Field label="Voice repeat"><TextInput name="voice_repeat" type="number" min={1} max={3} defaultValue={d?.voice_repeat ?? 1} className="figures w-20" /></Field>
      <Toggle name="hide_first_stage" checked={d?.hide_first_stage ?? false} label={t("Hide the first stage column ({counter_type.pipeline} board)")} />
      {d ? <SettingToggle name="display.pipelines_share_tv" on={own.get(d.id)?.["display.pipelines_share_tv"] !== false} label={t("Show every {counter_type.pipeline} of these {counter_plural}, not only the first")} /> : null}
      <Field label={t("{Counter_plural} shown")}><CheckList name="counter_ids" options={counterOpts} checked={d ? bound.get(d.id) ?? [] : []} empty={t("Add {counter_plural} first.")} /></Field>
      <Field label="Voice languages" help={t("None ticked: every {person} language that is on.")}>
        <CheckList name="voice_languages" options={Object.entries(LANGS).map(([id, label]) => ({ id, label }))} checked={d?.voice_languages ?? []} />
      </Field>
    </>
  );
  const shown = (d: (typeof rows)[number]) => (bound.get(d.id) ?? []).map((c) => counterName.get(c)).filter(Boolean).join(", ");
  const privacyWord = (d: (typeof rows)[number]) => (d.privacy === "masked_names" ? "Masked names" : t("{Token} numbers only"));
  return (
    <SettingsPage title={t("{Counter_type.display_plural}")}
      description={t("The TVs in your {hall_plural}: what each one shows and says when a {token} is called.")} scope={scopeNote(ctx)}
      actions={<RecordSheet title={t("Add {counter_type.display}")} triggerLabel={<><Plus size={16} aria-hidden />{t("Add {counter_type.display}")}</>} triggerClass={ADD} locationId={loc.id} save={save}>{fields()}</RecordSheet>}>
      <PlanRoom ctx={ctx} kind="displays" />
      <Steps steps={[<>On the TV, open <span className="figures font-semibold text-ink">/tv</span></>, "It shows a 6-digit code", "Press Pair below and type the code"]} />
      <SettingsCard flush>
        <Table head={["Name", "Status", t("{Counter_plural}"), ""]} empty={rows.length ? undefined : t("No {counter_type.display_plural} yet.")}>
          {rows.map((d) => (
            <tr key={d.id}>
              <Td><Primary sub={`${layoutWord(d.layout)} · ${privacyWord(d)}`}>{d.name}</Primary></Td>
              <Td nowrap>{status(d, checkedAt)}</Td>
              <Td className="text-ink-2">{shown(d) || "—"}</Td>
              <Td>
                <RowActions>
                  <DisplayPreview id={d.id} name={d.name} paired={Boolean(d.paired_at)} lastHeartbeat={d.last_heartbeat_at}
                    counters={shown(d)} layout={layoutWord(d.layout)} privacy={privacyWord(d)} languages={`${voiceWords(d)} · ${d.voice_repeat}×`} />
                  <VoiceTest id={d.id} paired={Boolean(d.paired_at)} languages={d.voice_languages?.length ? d.voice_languages : visitorLangs}
                    counter={firstCounter(d.id)} clips={tenantClips} />
                  <PairDisplay id={d.id} paired={Boolean(d.paired_at)} name={d.name} />
                  <RecordSheet title={d.name} triggerLabel="Edit" id={d.id} locationId={loc.id} save={save} remove={remove}>{fields(d)}</RecordSheet>
                </RowActions>
              </Td>
            </tr>
          ))}
        </Table>
      </SettingsCard>
      <OptionalCard title="Voice recordings" description={clips.length ? `${clips.length} of your own clips in use` : "TVs use the built-in voice. Upload your own clips only if you want a different voice."} flush>
        <VoiceClips counters={counters.map((c) => ({ id: c.id, name: c.name }))} labels={{ language: LANGS, keys: clipKeys }}
          clips={clips.map((c) => ({ id: c.id, language: c.language, clip_key: c.clip_key, url: `${base}/storage/v1/object/public/voice/${c.storage_path}` }))} />
      </OptionalCard>
    </SettingsPage>
  );
}

// ---------------------------------------------------------------- booking links

export async function BookingLinksSection({ ctx }: { ctx: ShellContext }) {
  const loc = ctx.currentLocation;
  if (!loc) return <NoLocation ctx={ctx} />;
  const t = createT(ctx.labels);
  const [links, { rows: providers, locations: provLocs }, made] = await Promise.all([listBookingLinks(loc.id), listProviders(), rpc<Record<string, number>>("booking_link_counts", { p_location_id: loc.id })]);
  const here = providers.filter((p) => (provLocs.get(p.id) ?? []).includes(loc.id)).map((p) => ({ id: p.id, label: p.name }));
  const save = saveRecordAction.bind(null, "booking_link");
  const slug = ctx.organisation.slug;
  const share = `${t("{Booking}")}, ${ctx.organisation.name}`;
  const remove = deleteRecordAction.bind(null, "booking_link");
  // Expiry (D-0196): each link closes at the end of its expiry date, in the {location}'s zone.
  const tz = ctx.clock.timeZone;
  const nowMs = await requestTime();
  const bounds = expiryBounds(tz, nowMs);
  const exp = new Map(links.map((l) => [l.id, linkExpiry(l.expires_at, tz, nowMs)]));
  const fields = (l?: (typeof links)[number]) => (
    <>
      <Field label="Label" help="Where you will share it, for example Website or Instagram bio."><TextInput name="label" defaultValue={l?.label ?? ""} required maxLength={60} /></Field>
      <Field label="Scope"><Select name="provider_id" options={here} value={l?.provider_id} blank={t("The whole {location}")} /></Field>
      <Field label="Expires on" help="The link stops working after this day. Up to two years ahead; change it here to extend.">
        <DateBox aria-label="Expires on" name="expires_on" required min={bounds.min} max={bounds.max}
          defaultValue={l && !exp.get(l.id)!.expired ? exp.get(l.id)!.expiresOn : bounds.aYear} />
      </Field>
      <Toggle name="active" checked={l?.active ?? false} label="On" />
    </>
  );
  return (
    <SettingsPage title={t("{Booking} links")} description={t("Public links {person_plural} use to book a {token} themselves. Share them on your website or social pages.")} scope={scopeNote(ctx)}
      actions={<RecordSheet title="Add link" triggerLabel={<><Plus size={16} aria-hidden />Add link</>} triggerClass={ADD} locationId={loc.id} save={addBookingLinkAction} share={share}>{fields()}</RecordSheet>}>
      {currentRobotCheck() ? null : (
        <div className="qd-banner qd-banner--warn" role="status"><span className="qd-banner__body">{t("These links take no {booking_plural} yet. QuDesk is still setting up the check that keeps robots out.")}</span></div>
      )}
      <SettingsCard flush>
      <Table head={["Label", "Link", "Status", "Expires", t("{Booking_plural} this month"), ""]} empty={links.length ? undefined : "No links yet."}>
        {links.map((l) => {
          const short = l.code && (!l.code_ends_at || Date.parse(l.code_ends_at) > nowMs) ? l.code : null;
          return (
            <tr key={l.id}>
              <Td><Primary sub={here.find((p) => p.id === l.provider_id)?.label ?? t("The whole {location}")}>{l.label}</Primary></Td>
              <Td>
                {short ? <span className="font-mono"><CopyLink path={`/b/${slug}/${short}`} /></span> : null}
                {short ? <span className="block text-caption text-ink-2">{l.code_ends_at ? `Old short address. It stops on ${formatPlainDate(linkExpiry(l.code_ends_at, tz, nowMs).expiresOn, ctx.clock.dateFormat)}.` : "Short address. Make a new, long one: it is safer."}</span>
                  : <span className="text-caption text-ink-2">Shown once, when it was made. Lost it? Make a new address.</span>}
              </Td>
              <Td nowrap><Badge tone={exp.get(l.id)!.expired ? "warn" : l.active ? "ok" : "neutral"}>{exp.get(l.id)!.expired ? "Expired" : l.active ? "On" : "Off"}</Badge></Td>
              <Td nowrap className="figures text-ink-2">{formatPlainDate(exp.get(l.id)!.expiresOn, ctx.clock.dateFormat)}</Td>
              <Td mono>{made.ok ? made.data[l.id] ?? 0 : "—"}</Td>
              <Td><RowActions>
                <RecordSheet title={`New address: ${l.label}`} triggerLabel="New address" id={l.id} save={renewBookingLinkAction} saveLabel="Make a new address" share={share}>
                  <p className="text-table text-ink-2">{short && !l.code_ends_at
                    ? "You get a new, long address. The short one keeps working for 30 days, so you have time to change your posters and pages. You can end it sooner here."
                    : "You get a new address, and the long one you use now stops at once. Change it everywhere you shared it."}</p>
                </RecordSheet>
                {short && l.code_ends_at ? (
                  <RecordSheet title={`End the old address: ${l.label}`} triggerLabel="End old address" id={l.id} save={endOldBookingCodeAction} saveLabel="End it now">
                    <p className="text-table text-ink-2">The short address stops at once. Do this when your posters and pages carry the new one.</p>
                  </RecordSheet>
                ) : null}
                <RecordSheet title={l.label} triggerLabel="Edit" id={l.id} locationId={loc.id} save={save} remove={remove}>{fields(l)}</RecordSheet>
              </RowActions></Td>
            </tr>
          );
        })}
      </Table>
      </SettingsCard>
    </SettingsPage>
  );
}

// ---------------------------------------------------------------- tags

const COLOURS = ["red", "amber", "blue", "green", "violet", "teal", "brown", "grey"] as const;
const SWATCH: Record<string, string> = { red: "bg-tag-red", amber: "bg-tag-amber", blue: "bg-tag-blue", green: "bg-tag-green", violet: "bg-tag-violet", teal: "bg-tag-teal", brown: "bg-tag-brown", grey: "bg-tag-grey" };

export async function TagsSection({ ctx, q, show }: { ctx: ShellContext; q: string; show: string }) {
  const t = createT(ctx.labels);
  const [all, mayAll] = await Promise.all([listTags(), ctx.user.isSuperAdmin || seesAllLocations(ctx.user.id)]);
  const words = q.trim().toLowerCase();
  const inactive = show === "inactive";
  const tags = words ? all.filter((g) => g.name.toLowerCase().includes(words)) : all;
  const names = new Map(ctx.locations.map((l) => [l.id, l.shortName]));
  const save = saveRecordAction.bind(null, "tag");
  const remove = deleteRecordAction.bind(null, "tag");
  const mayChange = (g: (typeof tags)[number]) => mayAll || (!!g.location_ids && g.location_ids.every((id) => names.has(id)));
  const fields = (g?: (typeof tags)[number]) => (
    <>
      <Field label="Name" help={t("Internal only: {tag_plural} never show on a TV, a print or a message.")}><TextInput name="name" defaultValue={g?.name ?? ""} required maxLength={30} /></Field>
      <Field label="Colour"><Select name="colour" options={COLOURS.map((c) => ({ id: c, label: c[0]!.toUpperCase() + c.slice(1) }))} value={g?.colour ?? "grey"} /></Field>
      <AppliesTo ctx={ctx} all={g ? !g.location_ids : mayAll} ids={g?.location_ids ?? []} mayAll={mayAll} />
    </>
  );
  return (
    <SettingsPage title={t("{Tag_plural}")} description={t("Short internal notes staff can put on a {visit}. They never show on a TV, a print or a message.")} scope={ORG_NOTE}>
      <ListSearch path="/settings/tags" q={q} show={inactive ? "inactive" : ""} label={t("Search {tag_plural}")} options={ACTIVE_OR_NOT}
        add={can(ctx, "tags.manage") ? <RecordSheet title={t("Add {tag}")} triggerLabel={<><Plus size={16} aria-hidden />{t("Add {tag}")}</>} triggerClass={ADD} save={save}>{fields()}</RecordSheet> : null} />
      <SettingsCard flush>
      {inactive ? <InactiveMasters ctx={ctx} kind="tag" q={q} open empty={<EmptyNote>{t("No inactive {tag_plural}.")}</EmptyNote>} /> : (
        <Table head={["Name", "Applies to", ""]} empty={tags.length ? undefined : words ? "Nothing found." : t("No {tag_plural} yet.")}>
          {tags.map((g) => (
            <tr key={g.id}>
              <Td><span className="flex items-center gap-2.5"><span className={`block size-3 shrink-0 rounded-xs ${SWATCH[g.colour] ?? "bg-tag-grey"}`} aria-hidden /><Primary>{g.name}</Primary></span></Td>
              <Td className="text-ink-2">{appliesText(g.location_ids, names, t("All {location_plural}"), t("other {location_plural}"))}</Td>
              <Td><RowActions>{mayChange(g) ? <RecordSheet title={g.name} triggerLabel="Edit" id={g.id} save={save} master="tag" remove={remove}>{fields(g)}</RecordSheet> : null}</RowActions></Td>
            </tr>
          ))}
        </Table>
      )}
      </SettingsCard>
    </SettingsPage>
  );
}
