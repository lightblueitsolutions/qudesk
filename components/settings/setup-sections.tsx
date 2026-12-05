import { deleteRecordAction, saveRecordAction, savePipelineAction, deletePipelineAction } from "@/app/actions/setup";
import type { ShellContext } from "@/lib/context/types";
import { createT, type T } from "@/lib/labels/format";
import { listLocations, storedSettings } from "@/lib/server/queries";
import {
  counterStaff, listBookingLinks, listCounters, listDisplays, listVoiceClips, listHalls, listPipelines, listProviders, listTags, locationUsers,
} from "@/lib/server/setup-queries";
import { supabaseServer } from "@/lib/supabase/server";
import { Field, TextInput } from "@/components/ui/field";
import { Badge, Panel, Table, Td } from "@/components/ui/panel";
import { CheckList, Select, Toggle } from "./fields";
import { CopyLink, PairDisplay } from "./setup-client";
import { DisplayPreview, VoiceClips, VoiceTest } from "./display-tools";
import { RecordSheet } from "./record-sheet";

/**
 * Settings list sections for branch setup (ux-spec §10.15): a table of records with an
 * Edit side sheet per row and an Add button. Each save goes through its own database
 * function (phase 2).
 */

const COUNTER_TYPES = ["front_desk", "service", "touchpoint", "pipeline"] as const;
const typeWord = (t: T, type: string) => t.word(`counter_type.${type}` as Parameters<T["word"]>[0]);
const meta = (ctx: ShellContext) => `${ctx.currentLocation?.name ?? ctx.organisation.name} · every change is audited`;
const can = (ctx: ShellContext, k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);

function NoLocation({ ctx }: { ctx: ShellContext }) {
  const t = createT(ctx.labels);
  return <Panel><p className="text-body text-ink-2">{t("Choose a {location} in the top bar first.")}</p></Panel>;
}

// ---------------------------------------------------------------- halls

export async function HallsSection({ ctx }: { ctx: ShellContext }) {
  const loc = ctx.currentLocation;
  if (!loc) return <NoLocation ctx={ctx} />;
  const t = createT(ctx.labels);
  const [halls, counters, displays] = await Promise.all([listHalls(loc.id), listCounters(loc.id), listDisplays(loc.id)]);
  const hallName = (h: { name: string | null }) => h.name ?? t.word("hall");
  const save = saveRecordAction.bind(null, "hall");
  const remove = deleteRecordAction.bind(null, "hall");
  const fields = (h?: { name: string | null; seats: number }) => (
    <>
      <Field label="Name" help={t("Leave blank to use the word \"{hall}\".")}><TextInput name="name" defaultValue={h?.name ?? ""} maxLength={60} /></Field>
      <Field label="Seats"><TextInput name="seats" type="number" min={1} max={2000} defaultValue={h?.seats ?? 30} required className="figures" /></Field>
    </>
  );
  return (
    <Panel title={t("{Hall_plural}")} meta={meta(ctx)} bodyClassName=""
      actions={<RecordSheet title={t("Add {hall}")} triggerLabel={t("Add {hall}")} triggerClass="qd-btn qd-btn--primary qd-btn--sm" locationId={loc.id} save={save}>{fields()}</RecordSheet>}>
      <Table head={["Name", "Seats", t("{Counter_plural}"), "TVs", ""]}>
        {halls.map((h) => {
          const cs = counters.filter((c) => c.default_hall_id === h.id);
          const tvs = displays.rows.filter((d) => (displays.counters.get(d.id) ?? []).some((cid) => cs.some((c) => c.id === cid)));
          return (
            <tr key={h.id}>
              <Td className="font-semibold">{hallName(h)}{h.is_default ? <span className="ml-2"><Badge>Default</Badge></span> : null}</Td>
              <Td mono>{h.seats}</Td>
              <Td>{cs.map((c) => c.name).join(", ") || "—"}</Td>
              <Td>{tvs.map((d) => d.name).join(", ") || "—"}</Td>
              <Td className="text-right">
                <RecordSheet title={hallName(h)} triggerLabel="Edit" id={h.id} locationId={loc.id} save={save} remove={h.is_default ? undefined : remove}>{fields(h)}</RecordSheet>
              </Td>
            </tr>
          );
        })}
      </Table>
    </Panel>
  );
}

// ---------------------------------------------------------------- counters

export async function CountersSection({ ctx }: { ctx: ShellContext }) {
  const loc = ctx.currentLocation;
  if (!loc) return <NoLocation ctx={ctx} />;
  const t = createT(ctx.labels);
  const [halls, counters, staff, users, displays] = await Promise.all([listHalls(loc.id), listCounters(loc.id), counterStaff(), locationUsers(loc.id), listDisplays(loc.id)]);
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
      <Field label={t("Default {hall}")}><Select name="default_hall_id" options={hallOpts} value={c?.default_hall_id ?? halls.find((h) => h.is_default)?.id} /></Field>
      {!c || c.type === "service" ? (
        <Field label="Who can call" help={t("Applies to {counter_type.service_plural}.")}>
          <Select name="call_by" options={Object.entries(CALL_BY).map(([id, label]) => ({ id, label }))} value={c?.call_by ?? "both"} />
        </Field>
      ) : null}
      <Field label="Who may work here" help={t("None ticked means everyone at this {location}.")}>
        <CheckList name="user_ids" options={userOpts} checked={c ? staff.get(c.id) ?? [] : []} empty={t("No {user_plural} at this {location} yet.")} />
      </Field>
    </>
  );
  return (
    <Panel title={t("{Counter_plural}")} meta={meta(ctx)} bodyClassName=""
      actions={<RecordSheet title={t("Add {counter}")} triggerLabel={t("Add {counter}")} triggerClass="qd-btn qd-btn--primary qd-btn--sm" locationId={loc.id} save={save}>{fields()}</RecordSheet>}>
      <Table head={["Name", "Type", t("{Hall}"), "Who may work here", "Who calls", t("{Counter_type.display}"), ""]} empty={counters.length ? undefined : t("No {counter_plural} yet.")}>
        {counters.map((c) => {
          const people = staff.get(c.id) ?? [];
          const tv = displays.rows.find((d) => (displays.counters.get(d.id) ?? []).includes(c.id));
          return (
            <tr key={c.id}>
              <Td><span className="font-semibold">{c.name}</span><span className="figures ml-2 text-caption text-ink-3">#{c.number}</span></Td>
              <Td>{typeWord(t, c.type)}</Td>
              <Td>{hallOpts.find((h) => h.id === c.default_hall_id)?.label ?? "—"}</Td>
              <Td className="text-ink-2">{people.length ? people.map((u) => userName.get(u)).filter(Boolean).join(", ") : "Everyone"}</Td>
              <Td>{c.type === "service" ? CALL_BY[c.call_by as keyof typeof CALL_BY] : "—"}</Td>
              <Td>{tv?.name ?? "—"}</Td>
              <Td className="text-right"><RecordSheet title={c.name} triggerLabel="Edit" id={c.id} locationId={loc.id} save={save} remove={remove}>{fields(c)}</RecordSheet></Td>
            </tr>
          );
        })}
      </Table>
    </Panel>
  );
}

// ---------------------------------------------------------------- pipelines

export async function PipelinesSection({ ctx }: { ctx: ShellContext }) {
  const loc = ctx.currentLocation;
  if (!loc) return <NoLocation ctx={ctx} />;
  const t = createT(ctx.labels);
  const [{ rows, stages, entry }, counters] = await Promise.all([listPipelines(loc.id), listCounters(loc.id)]);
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
        <p className="text-caption text-ink-3">{t("Changing the stages starts a new version. Earlier {order_plural} keep their stage names.")}</p>
      </>
    );
  };
  return (
    <Panel title={t("{Counter_type.pipeline_plural}")} meta={meta(ctx)} bodyClassName=""
      actions={<RecordSheet title={t("Add {counter_type.pipeline}")} triggerLabel={t("Add {counter_type.pipeline}")} triggerClass="qd-btn qd-btn--primary qd-btn--sm" locationId={loc.id} save={savePipelineAction}>{fields()}</RecordSheet>}>
      <Table head={["Name", "Stages", t("Entry {counter_plural}"), "Capacity", "Version", ""]} empty={rows.length ? undefined : t("No {counter_type.pipeline_plural} yet.")}>
        {rows.map((p) => (
          <tr key={p.id}>
            <Td className="font-semibold">{p.name}</Td>
            <Td className="text-ink-2">{stages.filter((s) => s.pipeline_id === p.id).map((s) => s.name).join(" → ")}</Td>
            <Td>{(entry.get(p.id) ?? []).map((c) => counterName.get(c)).filter(Boolean).join(", ") || "—"}</Td>
            <Td mono>{p.capacity ?? "—"}</Td>
            <Td mono>v{p.current_version}</Td>
            <Td className="text-right"><RecordSheet title={p.name} triggerLabel="Edit" id={p.id} locationId={loc.id} save={savePipelineAction} remove={deletePipelineAction}>{fields(p)}</RecordSheet></Td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

// ---------------------------------------------------------------- providers

export async function ProvidersSection({ ctx }: { ctx: ShellContext }) {
  const t = createT(ctx.labels);
  const db = await supabaseServer();
  const [{ rows, locations: provLocs }, locations, users] = await Promise.all([
    listProviders(), listLocations(),
    db.from("users").select("id, full_name").neq("status", "deactivated").order("full_name").limit(5000),
  ]);
  const userOpts = ((users.data ?? []) as { id: string; full_name: string }[]).map((u) => ({ id: u.id, label: u.full_name }));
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
      <Field label={t("Linked {user}")} help={t("Link a sign-in if this {provider} will use the {provider} screen.")}><Select name="user_id" options={userOpts} value={p?.user_id} blank="None" /></Field>
      <Field label={t("{Location_plural}")}><CheckList name="location_ids" options={locOpts} checked={p ? provLocs.get(p.id) ?? [] : ctx.currentLocation ? [ctx.currentLocation.id] : []} /></Field>
    </>
  );
  return (
    <Panel title={t("{Provider_plural}")} meta={`${ctx.organisation.name} · every change is audited`} bodyClassName=""
      actions={<RecordSheet title={t("Add {provider}")} triggerLabel={t("Add {provider}")} triggerClass="qd-btn qd-btn--primary qd-btn--sm" save={save}>{fields()}</RecordSheet>}>
      <Table head={["Name", "Target (min)", "Prefix", t("{Location_plural}"), t("Linked {user}"), ""]} empty={rows.length ? undefined : t("No {provider_plural} yet.")}>
        {rows.map((p) => (
          <tr key={p.id}>
            <Td className="font-semibold">{p.name}</Td>
            <Td mono>{p.target_minutes}</Td>
            <Td mono>{p.display_prefix ?? "—"}</Td>
            <Td mono>{(provLocs.get(p.id) ?? []).map((l) => locCode.get(l)).filter(Boolean).join(", ")}</Td>
            <Td>{userOpts.find((u) => u.id === p.user_id)?.label ?? "—"}</Td>
            <Td className="text-right"><RecordSheet title={p.name} triggerLabel="Edit" id={p.id} save={save} remove={remove}>{fields(p)}</RecordSheet></Td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}

// ---------------------------------------------------------------- displays

const LAYOUTS = { calls_next_five: "Current calls and the next five", columns_per_counter: "Two {counter_plural} side by side", calls_only: "Current calls only", pipeline_board: "{Counter_type.pipeline} board" } as const;

export async function DisplaysSection({ ctx, checkedAt }: { ctx: ShellContext; checkedAt: number }) {
  const loc = ctx.currentLocation;
  if (!loc) return <NoLocation ctx={ctx} />;
  const t = createT(ctx.labels);
  const [{ rows, counters: bound }, counters, clips, stored] = await Promise.all([listDisplays(loc.id), listCounters(loc.id), listVoiceClips(), storedSettings()]);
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
      <Field label={t("{Counter_plural} shown")}><CheckList name="counter_ids" options={counterOpts} checked={d ? bound.get(d.id) ?? [] : []} empty={t("Add {counter_plural} first.")} /></Field>
      <Field label="Voice languages" help={t("None ticked: every {person} language that is on.")}>
        <CheckList name="voice_languages" options={Object.entries(LANGS).map(([id, label]) => ({ id, label }))} checked={d?.voice_languages ?? []} />
      </Field>
    </>
  );
  return (
    <>
    <Panel title={t("{Counter_type.display_plural}")} meta={meta(ctx)} bodyClassName=""
      actions={<RecordSheet title={t("Add {counter_type.display}")} triggerLabel={t("Add {counter_type.display}")} triggerClass="qd-btn qd-btn--primary qd-btn--sm" locationId={loc.id} save={save}>{fields()}</RecordSheet>}>
      <p className="border-b border-line px-4 py-3 text-table text-ink-2">Open <span className="figures">/tv</span> on the TV. It shows a 6-digit code; enter it with Pair below.</p>
      <Table head={["Name", "Status", t("{Counter_plural}"), "Layout", "Privacy", ""]} empty={rows.length ? undefined : t("No {counter_type.display_plural} yet.")}>
        {rows.map((d) => (
          <tr key={d.id}>
            <Td className="font-semibold">{d.name}</Td>
            <Td>{status(d, checkedAt)}</Td>
            <Td>{(bound.get(d.id) ?? []).map((c) => counterName.get(c)).filter(Boolean).join(", ") || "—"}</Td>
            <Td className="text-ink-2">{layoutWord(d.layout)}</Td>
            <Td className="text-ink-2">{d.privacy === "masked_names" ? "Masked names" : t("{Token} numbers only")}</Td>
            <Td className="text-right">
              <div className="flex justify-end gap-2">
                <DisplayPreview id={d.id} name={d.name} paired={Boolean(d.paired_at)} lastHeartbeat={d.last_heartbeat_at}
                  counters={(bound.get(d.id) ?? []).map((c) => counterName.get(c)).filter(Boolean).join(", ")} layout={layoutWord(d.layout)}
                  privacy={d.privacy === "masked_names" ? "Masked names" : t("{Token} numbers only")} languages={`${voiceWords(d)} · ${d.voice_repeat}×`} />
                <VoiceTest id={d.id} paired={Boolean(d.paired_at)} languages={d.voice_languages?.length ? d.voice_languages : visitorLangs}
                  counter={firstCounter(d.id)} clips={tenantClips} />
                <PairDisplay id={d.id} paired={Boolean(d.paired_at)} name={d.name} />
                <RecordSheet title={d.name} triggerLabel="Edit" id={d.id} locationId={loc.id} save={save} remove={remove}>{fields(d)}</RecordSheet>
              </div>
            </Td>
          </tr>
        ))}
      </Table>
    </Panel>
    <Panel title="Voice recordings" meta="Your own clips replace the built-in voice" bodyClassName="">
      <VoiceClips counters={counters.map((c) => ({ id: c.id, name: c.name }))} labels={{ language: LANGS, keys: clipKeys }}
        clips={clips.map((c) => ({ id: c.id, language: c.language, clip_key: c.clip_key, url: `${base}/storage/v1/object/public/voice/${c.storage_path}` }))} />
    </Panel>
    </>
  );
}

// ---------------------------------------------------------------- booking links

export async function BookingLinksSection({ ctx }: { ctx: ShellContext }) {
  const loc = ctx.currentLocation;
  if (!loc) return <NoLocation ctx={ctx} />;
  const t = createT(ctx.labels);
  const [links, { rows: providers, locations: provLocs }] = await Promise.all([listBookingLinks(loc.id), listProviders()]);
  const here = providers.filter((p) => (provLocs.get(p.id) ?? []).includes(loc.id)).map((p) => ({ id: p.id, label: p.name }));
  const save = saveRecordAction.bind(null, "booking_link");
  const remove = deleteRecordAction.bind(null, "booking_link");
  const fields = (l?: (typeof links)[number]) => (
    <>
      <Field label="Label" help="Where you will share it, for example Website or Instagram bio."><TextInput name="label" defaultValue={l?.label ?? ""} required maxLength={60} /></Field>
      <Field label="Scope"><Select name="provider_id" options={here} value={l?.provider_id} blank={t("The whole {location}")} /></Field>
      <Toggle name="active" checked={l?.active ?? false} label="On" />
    </>
  );
  return (
    <Panel title={t("{Booking} links")} meta={meta(ctx)} bodyClassName=""
      actions={<RecordSheet title="Add link" triggerLabel="Add link" triggerClass="qd-btn qd-btn--primary qd-btn--sm" locationId={loc.id} save={save}>{fields()}</RecordSheet>}>
      <Table head={["Label", "Scope", "Link", "On/off", t("{Booking_plural} this month"), ""]} empty={links.length ? undefined : "No links yet."}>
        {links.map((l) => {
          const path = `/b/${ctx.organisation.slug}/${l.code}`;
          return (
            <tr key={l.id}>
              <Td className="font-semibold">{l.label}</Td>
              <Td>{here.find((p) => p.id === l.provider_id)?.label ?? t("The whole {location}")}</Td>
              <Td mono><CopyLink path={path} /></Td>
              <Td><Badge tone={l.active ? "ok" : "neutral"}>{l.active ? "On" : "Off"}</Badge></Td>
              <Td mono>—</Td>
              <Td className="text-right"><RecordSheet title={l.label} triggerLabel="Edit" id={l.id} locationId={loc.id} save={save} remove={remove}>{fields(l)}</RecordSheet></Td>
            </tr>
          );
        })}
      </Table>
    </Panel>
  );
}

// ---------------------------------------------------------------- tags

const COLOURS = ["red", "amber", "blue", "green", "violet", "teal", "brown", "grey"] as const;
const SWATCH: Record<string, string> = { red: "bg-tag-red", amber: "bg-tag-amber", blue: "bg-tag-blue", green: "bg-tag-green", violet: "bg-tag-violet", teal: "bg-tag-teal", brown: "bg-tag-brown", grey: "bg-tag-grey" };

export async function TagsSection({ ctx }: { ctx: ShellContext }) {
  const t = createT(ctx.labels);
  const tags = await listTags();
  const save = saveRecordAction.bind(null, "tag");
  const remove = deleteRecordAction.bind(null, "tag");
  const fields = (g?: (typeof tags)[number]) => (
    <>
      <Field label="Name" help={t("Internal only: {tag_plural} never show on a TV, a print or a message.")}><TextInput name="name" defaultValue={g?.name ?? ""} required maxLength={30} /></Field>
      <Field label="Colour"><Select name="colour" options={COLOURS.map((c) => ({ id: c, label: c[0]!.toUpperCase() + c.slice(1) }))} value={g?.colour ?? "grey"} /></Field>
    </>
  );
  return (
    <Panel title={t("{Tag_plural}")} meta={`${ctx.organisation.name} · every change is audited`} bodyClassName=""
      actions={can(ctx, "tags.manage") ? <RecordSheet title={t("Add {tag}")} triggerLabel={t("Add {tag}")} triggerClass="qd-btn qd-btn--primary qd-btn--sm" save={save}>{fields()}</RecordSheet> : null}>
      <Table head={["", "Name", "Used today", ""]} empty={tags.length ? undefined : t("No {tag_plural} yet.")}>
        {tags.map((g) => (
          <tr key={g.id}>
            <Td className="w-8"><span className={`block size-2 rounded-xs ${SWATCH[g.colour] ?? "bg-tag-grey"}`} aria-hidden /></Td>
            <Td className="font-semibold">{g.name}</Td>
            <Td mono>—</Td>
            <Td className="text-right"><RecordSheet title={g.name} triggerLabel="Edit" id={g.id} save={save} remove={remove}>{fields(g)}</RecordSheet></Td>
          </tr>
        ))}
      </Table>
    </Panel>
  );
}
