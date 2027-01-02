"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { setUnsaved } from "@/lib/ui/unsaved";
import {
  ArrowLeft, BookUser, Building2, Calendar, CalendarClock, ChartColumn, Check, ChevronDown, ChevronRight, DoorOpen, FileChartColumn, Globe,
  Languages, List, Lock, MapPin, Megaphone, MessageSquare, Route, ScrollText, ShieldAlert, ShieldCheck, SlidersHorizontal, ToggleRight,
  TriangleAlert, Users, type LucideIcon,
} from "lucide-react";
import { deleteRoleAction, saveRoleAction, type ActionState } from "@/lib/admin/actions";
import { FormStatus } from "@/components/ui/form-status";
import { Modal } from "@/components/ui/modal";
import { createT, type Labels } from "@/lib/labels/format";
import { BEHAVIOUR_LIMITS } from "@/lib/permissions/catalogue";
import { withNeeds, withoutDependents, type GroupIcon, type LocationScope } from "@/lib/permissions/groups";
import { DAY_CARDS, MATRIX_COLUMNS, SETTINGS_CARDS, SETTINGS_CARD_HEAD, SWITCH_GROUP, SWITCH_KEYS, type MatrixCard } from "@/lib/permissions/matrix";
import { ALL_REPORTS_KEY, REPORT_COLUMNS, REPORT_COLUMN_LABEL, expandReports } from "@/lib/permissions/reports";

export interface EditorItem { key: string; label: string; help: string; sensitive: boolean; grantable: boolean }
export interface EditorGroup { id: string; title: string; summary: string; icon: GroupIcon; items: EditorItem[] }
export interface EditorReportGroup { id: string; title: string; reports: { id: string; title: string }[] }
export interface EditorRole {
  id: string | null; name: string; rawName: string; description: string; rawDescription: string;
  tier: number; scope: LocationScope; templateKey: string | null; permissions: string[];
  /** Catalogue keys added after this role was last saved: badged "New" until the next save. */
  newKeys: string[];
}

const ICONS: Record<GroupIcon, LucideIcon> & Record<string, LucideIcon | undefined> = {
  calendar: Calendar, "door-open": DoorOpen, megaphone: Megaphone, route: Route, "shield-alert": ShieldAlert, "book-user": BookUser,
  building: Building2, users: Users, sliders: SlidersHorizontal, "chart-column": ChartColumn, "scroll-text": ScrollText,
  "building-2": Building2, languages: Languages, list: List, "calendar-clock": CalendarClock, "sliders-horizontal": SlidersHorizontal,
  "message-square": MessageSquare, "shield-check": ShieldCheck,
};

type Tri = "none" | "some" | "all";
interface Col { id: string; label: string }
/** One grid row: a key per column (or none, shown disabled) and the further ticks of its Other column. */
interface GridRow { id: string; label: string; cells: Partial<Record<string, string>>; other: string[] }

const MODULE_COLS: Col[] = MATRIX_COLUMNS.map((c) => ({ id: c.id, label: c.label }));
const REPORT_COLS: Col[] = REPORT_COLUMNS.map((c) => ({ id: c, label: REPORT_COLUMN_LABEL[c] }));

const cellKeys = (r: GridRow) => Object.values(r.cells).filter((k): k is string => !!k);
/** What Full access ticks: every column and every tick in Other except behaviour limits (v6.1 §6.3). */
const fullOf = (r: GridRow) => [...cellKeys(r), ...r.other.filter((k) => !BEHAVIOUR_LIMITS.has(k))];
/** Everything in a row, limits included: unticking Full access or View clears them too. */
const allOf = (r: GridRow) => [...cellKeys(r), ...r.other];
const triOf = (keys: string[], on: (k: string) => boolean): Tri => {
  const n = keys.filter(on).length;
  return n === 0 ? "none" : n === keys.length ? "all" : "some";
};

/**
 * The role editor (Role Master, v6 §8.6, D-0161; earlier D-0109, D-0140, D-0151). One component
 * creates, edits, copies and shows (read only) a role. New roles take two steps, Details then
 * Access, with Proceed and Cancel pinned to the bottom. Access is one card per area: daily
 * work first, then one card per Settings group, each a grid of Area | Full | View | Create &
 * edit | Delete | Other, where Other lists the row's further ticks. Ticking anything in a row
 * ticks its View (shown as a muted tick); unticking View clears the row. Every card has Select
 * all per column, and the top card does the same across all of them. Switches that follow the
 * role alone come next, then Reports with its all-reports switch. Every tick box here is a
 * square tick, not a switch (owner, 2026-12-12).
 */
export function RoleEditor({ role, groups, reportGroups, labels, canEdit, canDelete, askDelete = false, canAllScope, people, basedOn }: {
  role: EditorRole;
  groups: EditorGroup[];
  reportGroups: EditorReportGroup[];
  labels: Labels;
  canEdit: boolean;
  /** roles.delete: may mark the role inactive. */
  canDelete: boolean;
  /** Open the "mark inactive" question at once (the list's delete icon). */
  askDelete?: boolean;
  canAllScope: boolean;
  people: string[];
  basedOn: string | null;
}) {
  const t = createT(labels);
  const router = useRouter();
  const locked = role.tier === 1;
  const editable = canEdit && !locked;
  const allKeys = useMemo(() => groups.flatMap((g) => g.items.map((i) => i.key)), [groups]);
  const byKey = useMemo(() => new Map(groups.flatMap((g) => g.items.map((i) => [i.key, i] as const))), [groups]);
  const initial = useMemo(() => new Set(locked ? allKeys : role.permissions), [locked, allKeys, role.permissions]);
  const fresh = useMemo(() => new Set(role.id ? role.newKeys : []), [role.id, role.newKeys]);

  const [held, setHeld] = useState<Set<string>>(initial);
  const [scope, setScope] = useState<LocationScope>(locked ? "all" : role.scope);
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description);
  const [step, setStep] = useState<1 | 2>(role.id || !editable ? 2 : 1);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [askDiscard, setAskDiscard] = useState(false);
  const [askEmpty, setAskEmpty] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(askDelete && canDelete && !locked && people.length === 0);
  const allowEmpty = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  // What was typed before the page was ready to listen stands in the box, but was heard by nobody: Cancel would drop it without asking.
  useLayoutEffect(() => {
    const typed = (k: string) => (formRef.current?.elements.namedItem(k) as HTMLInputElement | null)?.value;
    setName((n) => typed("name") ?? n);
    setDescription((d) => typed("description") ?? d);
  }, []);

  const [state, action, pending] = useActionState(async (prev: ActionState, f: FormData) => {
    f.set("cid", crypto.randomUUID()); // one id per press; the button is disabled while saving
    const r = await saveRoleAction(prev, f);
    if (r.ok && !role.id && r.id) router.replace(`/settings/roles?role=${r.id}`);
    return r;
  }, {} as ActionState);
  const [delState, delAction, deleting] = useActionState(async (prev: ActionState, f: FormData) => {
    f.set("cid", crypto.randomUUID());
    const r = await deleteRoleAction(prev, f);
    if (r.ok) router.replace("/settings/roles");
    return r;
  }, {} as ActionState);

  // ------------------------------------------------------------ what is on
  const effective = useMemo(() => expandReports(held), [held]);
  const allReports = held.has(ALL_REPORTS_KEY);
  const on = (k: string) => effective.has(k);
  const grantable = (k: string) => byKey.get(k)?.grantable ?? false;
  const canTick = (k: string) => editable && (grantable(k) || on(k));

  const add = (keys: string[]) => {
    if (!editable) return;
    setHeld((h) => new Set(withNeeds([...h, ...keys.filter(grantable)])));
  };
  const remove = (keys: string[]) => {
    if (!editable) return;
    setHeld((h) => {
      let left = [...h];
      for (const k of keys) left = withoutDependents(left, k);
      return new Set(left);
    });
  };
  /** One cell. Auto-View: anything in a row brings its View; unticking View clears the row. */
  const tick = (r: GridRow, key: string, v: boolean) => {
    if (v) add([key, ...(r.cells.view ? [r.cells.view] : [])]);
    else remove(key === r.cells.view ? allOf(r) : [key]);
  };
  const setFull = (rows: GridRow[], v: boolean) => {
    if (v) add(rows.flatMap((r) => [...fullOf(r)]));
    else remove(rows.flatMap(allOf));
  };
  const setColumn = (rows: GridRow[], col: string, v: boolean) => {
    const withCol = rows.filter((r) => r.cells[col]);
    if (v) add(withCol.flatMap((r) => [r.cells[col]!, ...(r.cells.view ? [r.cells.view] : [])]));
    else remove(col === "view" ? withCol.flatMap(allOf) : withCol.map((r) => r.cells[col]!));
  };

  // ------------------------------------------------------------ rows
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const cardOf = (c: MatrixCard, settings: boolean) => {
    const g = c.groupId ? groupById.get(c.groupId) : undefined;
    const rows = c.rows.map((r, i): GridRow => ({
      id: `${c.id}-${i}`, label: settings ? r.label : t(r.label),
      cells: { view: r.view, manage: r.manage, delete: r.delete, export: r.export }, other: [...(r.other ?? [])],
    })).filter((r) => allOf(r).some((k) => byKey.has(k)));
    const title = g?.title ?? (settings ? (c.title ?? "") : t(c.title ?? ""));
    return { id: c.id, title, summary: g?.summary, icon: ICONS[g?.icon ?? c.icon ?? "sliders"] ?? SlidersHorizontal, rows };
  };
  const dayCards = DAY_CARDS.map((c) => cardOf(c, false)).filter((c) => c.rows.length);
  const settingsCards = SETTINGS_CARDS.map((c) => cardOf(c, true)).filter((c) => c.rows.length);
  const everyModuleRow = [...dayCards, ...settingsCards].flatMap((x) => x.rows);
  const switchGroup = groupById.get(SWITCH_GROUP);
  const switchItems = SWITCH_KEYS.map((k) => byKey.get(k)).filter((i): i is EditorItem => !!i);
  const reportRows = reportGroups.map((rg) => ({
    rg,
    rows: rg.reports.map((r): GridRow => ({ id: `report-${r.id}`, label: r.title, cells: { view: `reports.${r.id}.view`, export: `reports.${r.id}.export` }, other: [] })),
  }));
  const card = (x: (typeof dayCards)[number]) => (
    <GridCard
      key={x.id} id={x.id} title={x.title} summary={x.summary} icon={x.icon} cols={MODULE_COLS} rows={x.rows}
      isOpen={!closed.has(x.id)} onToggleOpen={() => setClosed((s) => toggled(s, x.id))}
      on={on} canTick={canTick} editable={editable} byKey={byKey} fresh={fresh}
      onTick={tick} onFull={setFull} onColumn={setColumn}
    />
  );

  // ------------------------------------------------------------ summary and changes
  const counted = allKeys.filter((k) => on(k));
  const added = [...held].filter((k) => !initial.has(k));
  const removed = [...initial].filter((k) => !held.has(k));
  const scopeChanged = !locked && scope !== role.scope;
  const textChanged = name !== role.name || description !== role.description;
  const dirty = added.length + removed.length > 0 || scopeChanged || textChanged;
  const unsavedId = useId();
  useEffect(() => {
    setUnsaved(unsavedId, dirty && editable);
    return () => setUnsaved(unsavedId, false);
  }, [unsavedId, dirty, editable]);
  const sensitiveHeld = allKeys.filter((k) => on(k) && byKey.get(k)?.sensitive);
  const nameOk = name.trim().length >= 2;

  const cancel = () => (dirty && editable ? setAskDiscard(true) : router.push("/settings/roles"));
  const proceed = () => {
    if (step === 1) {
      if (!nameOk) { formRef.current?.reportValidity(); return; }
      setStep(2);
      return;
    }
    formRef.current?.requestSubmit();
  };

  return (
    <div className="@container flex min-w-0 flex-col gap-4 pb-2">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/settings/roles" className="qd-btn qd-btn--ghost qd-btn--sm"><ArrowLeft size={16} aria-hidden /> All roles</Link>
        {basedOn ? <span className="text-caption text-ink-3">{basedOn}</span> : null}
      </div>

      <ol className="flex flex-wrap items-center gap-2" aria-label="Steps">
        {([[1, "Details"], [2, "Access"]] as const).map(([n, label]) => {
          const current = step === n;
          const reachable = n === 1 || nameOk;
          return (
            <li key={n} className="flex items-center gap-2">
              {n === 2 ? <span aria-hidden className="h-px w-6 bg-line" /> : null}
              <button
                type="button" onClick={() => reachable && setStep(n)} disabled={!reachable} aria-current={current ? "step" : undefined}
                className={`inline-flex h-8 items-center gap-2 rounded-full border px-3 text-small font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${current ? "border-brand bg-brand-subtle text-brand-text" : "border-line text-ink-2 hover:bg-hover"}`}
              >
                <span className={`inline-flex size-5 items-center justify-center rounded-full text-caption ${current ? "bg-brand text-on-brand" : "bg-sunken text-ink-3"}`}>{n}</span>
                {label}
              </button>
            </li>
          );
        })}
      </ol>

      <form
        id="role-form" ref={formRef} action={action} className="flex min-w-0 flex-col gap-4"
        onSubmit={(e) => {
          if (step !== 2) { e.preventDefault(); return; }
          if (counted.length === 0 && !allowEmpty.current) { e.preventDefault(); setAskEmpty(true); return; }
          allowEmpty.current = false;
        }}
      >
        {role.id ? (
          <>
            <input type="hidden" name="id" value={role.id} />
            {/* Unchanged names keep their placeholders, so they follow the tenant's words (D-0025). */}
            <input type="hidden" name="raw_name" value={role.rawName} />
            <input type="hidden" name="shown_name" value={role.name} />
            <input type="hidden" name="raw_description" value={role.rawDescription} />
            <input type="hidden" name="shown_description" value={role.description} />
          </>
        ) : null}
        {role.templateKey ? <input type="hidden" name="template_key" value={role.templateKey} /> : null}
        <input type="hidden" name="location_scope" value={scope} />
        {[...held].map((k) => <input key={k} type="hidden" name="permissions" value={k} />)}

        {/* Step 1: details. Kept in the form while hidden, so its fields are sent on save. */}
        <section className="rounded-panel border border-line bg-surface" hidden={step !== 1}>
          <div className="grid grid-cols-1 gap-4 p-4 tablet:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
            <label className="qd-field">
              <span className="qd-label">Role name</span>
              <input
                name="name" className="qd-input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={60}
                disabled={!editable} autoFocus={!role.id}
              />
              <span className="text-caption text-ink-3">Required, and different from every other role.</span>
            </label>
            <label className="qd-field">
              <span className="qd-label">What this role is for</span>
              <input
                name="description" className="qd-input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300}
                disabled={!editable} placeholder={t("For example: books and checks in at one {location}")}
              />
              <span className="text-caption text-ink-3">Optional.</span>
            </label>
          </div>
          <fieldset className="border-t border-line p-4" disabled={!editable}>
            <legend className="sr-only">Where this role applies</legend>
            <p className="qd-label mb-2">Where this role applies</p>
            <div className="grid grid-cols-1 gap-2 tablet:grid-cols-2">
              <ScopeCard
                icon={MapPin} checked={scope === "assigned"} onPick={() => setScope("assigned")}
                title={t("Only their own {location_plural}")}
                text={t("Each {user} works at the {location_plural} ticked on their profile.")}
              />
              <ScopeCard
                icon={Globe} checked={scope === "all"} onPick={() => setScope("all")} disabled={!canAllScope && scope !== "all"}
                title={t("Every {location}")}
                text={canAllScope || scope === "all"
                  ? t("All {location_plural} in the {organisation}, including ones added later.")
                  : t("Only someone who sees every {location} can give this.")}
              />
            </div>
          </fieldset>
          {role.id && canDelete && !locked ? (
            <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3">
              <span className="min-w-0 flex-1 text-small text-ink-3">
                {people.length ? t("Move its {user_plural} to another role before marking it inactive.") : t("Marking it inactive takes it off the role list; it stays on the history of {user_plural} who had it.")}
              </span>
              <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setConfirmDelete(true)} disabled={people.length > 0}>Mark inactive</button>
            </div>
          ) : null}
        </section>
        {step === 1 ? <FormStatus state={state} /> : null}

        {/* Step 2: access. */}
        <div hidden={step !== 2} className="flex min-w-0 flex-col gap-4">
          {locked ? (
            <p className="flex items-center gap-2 rounded-panel border border-line bg-sunken px-4 py-3 text-table text-ink-2">
              <Lock size={16} aria-hidden /> The super admin holds every permission at every {t.word("location")} and cannot be changed.
            </p>
          ) : null}

          <div className="grid grid-cols-1 items-start gap-4 @5xl:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="flex min-w-0 flex-col gap-3">
              {/* Grid-wide Select all, per column, across every module group. */}
              <section className="rounded-panel border border-line bg-surface" aria-label="Select all areas">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[52rem] border-collapse text-table">
                    <GridHead cols={MODULE_COLS} first="Every area" />
                    <tbody>
                      <tr>
                        <th scope="row" className="px-4 py-2 text-left text-caption font-semibold text-ink-3">Select all</th>
                        <td className="px-2 py-2 text-center">
                          <TriBox state={triOf(everyModuleRow.flatMap(fullOf), on)} disabled={!editable} label="Full access to every area"
                            onChange={(v) => setFull(everyModuleRow, v)} />
                        </td>
                        {MODULE_COLS.map((c) => {
                          const keys = everyModuleRow.map((r) => r.cells[c.id]).filter((k): k is string => !!k);
                          return (
                            <td key={c.id} className="px-2 py-2 text-center">
                              {keys.length ? <TriBox state={triOf(keys, on)} disabled={!editable} label={`${c.label}: every area`} onChange={(v) => setColumn(everyModuleRow, c.id, v)} />
                                : <TriBox state="none" disabled label={`${c.label}: not used`} onChange={() => {}} />}
                            </td>
                          );
                        })}
                        <td />
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>

              <h2 className="mt-2 text-h3 font-semibold text-ink">Daily work</h2>
              {dayCards.map(card)}

              <h2 className="mt-2 text-h3 font-semibold text-ink">Settings</h2>
              {settingsCards.map((x, i) => (
                <div key={x.id} className="flex flex-col gap-2">
                  {i === 0 || SETTINGS_CARD_HEAD[x.id] !== SETTINGS_CARD_HEAD[settingsCards[i - 1]!.id] ? (
                    <p className="mt-1 text-caption font-semibold uppercase tracking-wide text-ink-3">
                      {SETTINGS_CARD_HEAD[x.id] === "master" ? "Master Settings" : SETTINGS_CARD_HEAD[x.id] === "rule" ? "Rule Settings" : "Audit Trail"}
                    </p>
                  ) : null}
                  {card(x)}
                </div>
              ))}

              {switchGroup && switchItems.length ? (
                <>
                  <h2 className="mt-2 text-h3 font-semibold text-ink">Other switches</h2>
                  <section className="rounded-panel border border-line bg-surface" aria-labelledby="sw-control">
                    <header className="flex items-center gap-3 border-b border-line px-4 py-3">
                      <TriBox state={triOf(switchItems.map((i) => i.key), on)} disabled={!editable} label={`All of ${switchGroup.title}`}
                        onChange={(v) => (v ? add(switchItems.map((i) => i.key)) : remove(switchItems.map((i) => i.key)))} />
                      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-control bg-brand-subtle text-brand-text"><ShieldAlert size={16} aria-hidden /></span>
                      <div className="min-w-0 flex-1">
                        <h3 id="sw-control" className="text-h3 font-semibold text-ink">{switchGroup.title}</h3>
                        <p className="text-caption text-ink-3">{switchGroup.summary}</p>
                      </div>
                    </header>
                    <ul className="grid grid-cols-1 gap-1 p-2 tablet:grid-cols-2">
                      {switchItems.map((i) => (
                        <li key={i.key}>
                          <label className={`flex items-start gap-3 rounded-control px-2 py-2 ${canTick(i.key) ? "cursor-pointer hover:bg-hover" : "cursor-not-allowed opacity-70"}`}>
                            <input type="checkbox" className="qd-tick mt-0.5 shrink-0" checked={on(i.key)} disabled={!canTick(i.key)}
                              onChange={(e) => (e.target.checked ? add([i.key]) : remove([i.key]))} />
                            <span className="min-w-0">
                              <span className="flex flex-wrap items-center gap-1.5 text-table font-semibold text-ink">
                                {i.label}{i.sensitive ? <TriangleAlert size={12} aria-label="Sensitive" className="text-warn" /> : null}
                                {fresh.has(i.key) ? <NewBadge /> : null}
                              </span>
                              <span className="block text-caption text-ink-3">{i.help}</span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </section>
                </>
              ) : null}

              <h2 className="mt-2 flex items-center gap-2 text-h3 font-semibold text-ink"><FileChartColumn size={16} aria-hidden /> Reports</h2>
              <section className="rounded-panel border border-line bg-surface">
                <label className={`flex items-start gap-3 px-4 py-3 ${canTick(ALL_REPORTS_KEY) ? "cursor-pointer" : "cursor-not-allowed opacity-70"}`}>
                  <input type="checkbox" className="qd-tick mt-0.5 shrink-0" checked={allReports} disabled={!canTick(ALL_REPORTS_KEY)}
                    onChange={(e) => (e.target.checked ? add([ALL_REPORTS_KEY]) : remove([ALL_REPORTS_KEY]))} />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5 text-table font-semibold text-ink">
                      Full access to all reports {fresh.has(ALL_REPORTS_KEY) ? <NewBadge /> : null}
                    </span>
                    <span className="block text-caption text-ink-3">Every report, to see and export, including reports added to QuDesk later.</span>
                  </span>
                </label>
                {!allReports ? (
                  <p className="flex items-center gap-2 border-t border-line bg-sunken px-4 py-2 text-caption text-ink-2">
                    <ToggleRight size={14} aria-hidden /> New reports are off until you give access here.
                  </p>
                ) : null}
              </section>
              {reportRows.map(({ rg, rows }) => (
                <GridCard
                  key={rg.id} id={`rg-${rg.id}`} title={rg.title} icon={ChartColumn} cols={REPORT_COLS} rows={rows}
                  isOpen={!closed.has(`rg-${rg.id}`)} onToggleOpen={() => setClosed((s) => toggled(s, `rg-${rg.id}`))}
                  on={on} canTick={(k) => !allReports && canTick(k)} editable={editable && !allReports} byKey={byKey} fresh={fresh}
                  onTick={tick} onFull={setFull} onColumn={setColumn}
                />
              ))}
            </div>

            <aside className="flex min-w-0 flex-col gap-3 @5xl:sticky @5xl:top-4">
              <section className="rounded-panel border border-line bg-surface">
                <div className="border-b border-line px-4 py-3">
                  <h3 className="text-h3 font-semibold text-ink">What this role can do</h3>
                  <p className="text-caption text-ink-3">{people.length ? `${people.length} ${people.length === 1 ? t.word("user") : t.word("user", true)} on this role` : t("No {user_plural} on this role yet")}</p>
                </div>
                <div className="flex flex-col gap-3 p-4">
                  <div className="flex items-baseline gap-2">
                    <span className="figures text-fig-m font-bold text-ink">{counted.length}</span>
                    <span className="text-small text-ink-3">of {allKeys.length} permissions</span>
                  </div>
                  <div className="qd-meter" aria-hidden><span style={{ width: `${Math.round((counted.length / allKeys.length) * 100)}%` }} /></div>
                  <p className="flex items-start gap-2 text-small text-ink-2">
                    {scope === "all" ? <Globe size={14} aria-hidden className="mt-0.5 shrink-0" /> : <MapPin size={14} aria-hidden className="mt-0.5 shrink-0" />}
                    {scope === "all" ? t("Works at every {location}.") : t("Works only at their own {location_plural}.")}
                  </p>
                  {fresh.size ? <p className="text-caption text-ink-3"><NewBadge /> marks what was added to QuDesk since this role was last saved. It is off until you tick it.</p> : null}
                </div>
              </section>
              {sensitiveHeld.length ? (
                <section className="rounded-panel border border-line bg-surface">
                  <div className="flex items-center gap-2 border-b border-line px-4 py-3">
                    <TriangleAlert size={16} aria-hidden className="text-warn" />
                    <h3 className="text-h3 font-semibold text-ink">Watch list</h3>
                    <span className="figures ml-auto text-caption text-ink-3">{sensitiveHeld.length}</span>
                  </div>
                  <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto p-4 text-small text-ink-2">
                    {sensitiveHeld.map((k) => <li key={k}>{byKey.get(k)?.label}</li>)}
                  </ul>
                </section>
              ) : null}
              {people.length ? (
                <section className="rounded-panel border border-line bg-surface px-4 py-3">
                  <p className="qd-label mb-1">{t("{User_plural} on this role")}</p>
                  <p className="text-small text-ink-2">{people.slice(0, 12).join(", ")}{people.length > 12 ? ` and ${people.length - 12} more` : ""}</p>
                </section>
              ) : null}
            </aside>
          </div>
        </div>
      </form>

      {/* Pinned footer: always in view while scrolling. */}
      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-3 rounded-panel border border-line bg-surface px-4 py-3 shadow-dialog">
        <div className="min-w-0 flex-1 text-small">
          <span className="figures font-semibold text-ink">{counted.length} of {allKeys.length} permissions</span>
          {editable ? (
            <span className="ml-2 text-ink-3">
              {dirty
                ? `· Not saved: ${[added.length ? `${added.length} added` : "", removed.length ? `${removed.length} removed` : "", scopeChanged ? "where it applies changed" : "", textChanged ? "details changed" : ""].filter(Boolean).join(", ")}`
                : role.id ? <span className="inline-flex items-center gap-1"><Check size={14} aria-hidden /> All changes saved</span> : null}
            </span>
          ) : null}
          {step === 2 ? <FormStatus state={state} savedText="Role saved. Everyone on it has the new access from their next page." /> : null}
          <FormStatus state={delState} />
        </div>
        {editable ? (
          <>
            <button type="button" className="qd-btn qd-btn--secondary" onClick={cancel}>Cancel</button>
            <button type="button" className="qd-btn qd-btn--primary" onClick={proceed} disabled={pending || (step === 2 && !dirty && !!role.id)}>
              {pending ? "Saving" : "Proceed"}
            </button>
          </>
        ) : (
          <Link href="/settings/roles" className="qd-btn qd-btn--secondary">Close</Link>
        )}
      </div>

      <Modal
        open={askDiscard} onClose={() => setAskDiscard(false)} title="Discard changes?" size="sm"
        footer={<>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setAskDiscard(false)}>Keep editing</button>
          <button type="button" className="qd-btn qd-btn--danger" onClick={() => { setAskDiscard(false); router.push("/settings/roles"); }}>Discard</button>
        </>}
      >
        <p className="text-table text-ink-2">The changes to this role are not saved. Leaving now loses them.</p>
      </Modal>
      <Modal
        open={askEmpty} onClose={() => setAskEmpty(false)} title="Save a role with no permissions?" size="sm"
        footer={<>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setAskEmpty(false)}>Keep editing</button>
          <button type="button" className="qd-btn qd-btn--primary" onClick={() => { setAskEmpty(false); allowEmpty.current = true; formRef.current?.requestSubmit(); }}>Save anyway</button>
        </>}
      >
        <p className="text-table text-ink-2">{t("Nothing is ticked. {User_plural} on this role can only open their own profile.")}</p>
      </Modal>
      {role.id ? (
        <Modal
          open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Mark this role inactive?" size="sm"
          footer={<>
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setConfirmDelete(false)}>Keep</button>
            <form action={delAction}>
              <input type="hidden" name="id" value={role.id} />
              <button type="submit" className="qd-btn qd-btn--danger" disabled={deleting}>Mark inactive</button>
            </form>
          </>}
        >
          <p className="text-table text-ink-2">{t("It leaves the role list and stays on the history of {user_plural} who had it.")}</p>
        </Modal>
      ) : null}
    </div>
  );
}

const toggled = (s: Set<string>, id: string) => {
  const n = new Set(s);
  if (n.has(id)) n.delete(id); else n.add(id);
  return n;
};

function GridHead({ cols, first }: { cols: Col[]; first: string }) {
  return (
    <thead>
      <tr className="border-b border-line bg-sunken text-caption font-semibold uppercase tracking-wide text-ink-3">
        <th scope="col" className="w-[30%] px-4 py-2 text-left">{first}</th>
        <th scope="col" className="w-16 px-2 py-2 text-center">Full</th>
        {cols.map((c) => <th key={c.id} scope="col" className="w-24 whitespace-nowrap px-2 py-2 text-center">{c.label}</th>)}
        <th scope="col" className="px-3 py-2 text-left">Other</th>
      </tr>
    </thead>
  );
}

/** One group card: heading with its tri-state, the column headers, Select all per column, then the rows. */
function GridCard({ id, title, summary, icon: Icon, cols, rows, isOpen, onToggleOpen, on, canTick, editable, byKey, fresh, onTick, onFull, onColumn }: {
  id: string; title: string; summary?: string; icon: LucideIcon; cols: Col[]; rows: GridRow[];
  isOpen: boolean; onToggleOpen: () => void;
  on: (k: string) => boolean; canTick: (k: string) => boolean; editable: boolean;
  byKey: Map<string, EditorItem>; fresh: Set<string>;
  onTick: (r: GridRow, key: string, v: boolean) => void;
  onFull: (rows: GridRow[], v: boolean) => void;
  onColumn: (rows: GridRow[], col: string, v: boolean) => void;
}) {
  const groupFull = rows.flatMap(fullOf);
  const n = groupFull.filter(on).length;
  const anyNew = rows.some((r) => allOf(r).some((k) => fresh.has(k)));
  return (
    <section className="rounded-panel border border-line bg-surface" aria-labelledby={`grp-${id}`}>
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <TriBox state={triOf(groupFull, on)} disabled={!editable} label={`Full access to ${title}`} onChange={(v) => onFull(rows, v)} />
        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-control bg-brand-subtle text-brand-text"><Icon size={16} aria-hidden /></span>
        <button type="button" onClick={onToggleOpen} aria-expanded={isOpen} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <span className="min-w-0 flex-1">
            <span id={`grp-${id}`} className="flex flex-wrap items-center gap-1.5 text-h3 font-semibold text-ink">{title}{anyNew ? <NewBadge /> : null}</span>
            {summary ? <span className="block text-caption text-ink-3">{summary}</span> : null}
          </span>
          <span className="figures shrink-0 text-caption text-ink-3">{n}/{groupFull.length}</span>
          {isOpen ? <ChevronDown size={16} aria-hidden className="shrink-0 text-ink-3" /> : <ChevronRight size={16} aria-hidden className="shrink-0 text-ink-3" />}
        </button>
      </header>
      {isOpen ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[58rem] table-fixed border-collapse text-table">
            <GridHead cols={cols} first="Area" />
            <tbody>
              <tr className="border-b border-line">
                <th scope="row" className="px-4 py-1.5 text-left text-caption font-semibold text-ink-3">Select all</th>
                <td />
                {cols.map((c) => {
                  const keys = rows.map((r) => r.cells[c.id]).filter((k): k is string => !!k);
                  return (
                    <td key={c.id} className="px-2 py-1.5 text-center">
                      {keys.length ? <TriBox state={triOf(keys, on)} disabled={!editable} label={`${c.label}: all of ${title}`} onChange={(v) => onColumn(rows, c.id, v)} />
                        : <span className="text-ink-4" aria-hidden>–</span>}
                    </td>
                  );
                })}
                <td />
              </tr>
              {rows.map((r) => {
                const other = r.other.filter((k) => byKey.has(k));
                const isNew = allOf(r).some((k) => fresh.has(k));
                const viewKey = r.cells.view;
                // View is implied when something else in the row needs it: shown as a muted tick.
                const implied = !!viewKey && on(viewKey) && allOf(r).some((k) => k !== viewKey && on(k));
                return (
                  <tr key={r.id} className="border-b border-line last:border-0">
                    <th scope="row" className="px-4 py-2.5 text-left font-semibold text-ink">
                      <span className="flex flex-wrap items-center gap-1.5">{r.label}{isNew ? <NewBadge /> : null}</span>
                    </th>
                    <td className="px-2 py-2.5 text-center">
                      <TriBox state={triOf(fullOf(r), on)} disabled={!editable || !fullOf(r).some(canTick)} label={`${r.label}: Full`} onChange={(v) => onFull([r], v)} />
                    </td>
                    {cols.map((c) => {
                      const k = r.cells[c.id];
                      const item = k ? byKey.get(k) : undefined;
                      return (
                        <td key={c.id} className="px-2 py-2.5 text-center">
                          {item ? (
                            <span className="relative inline-flex">
                              <TriBox state={on(item.key) ? "all" : "none"} implied={c.id === "view" && implied} disabled={!canTick(item.key)} label={`${r.label}: ${c.label}`} title={`${item.label}. ${item.help}`}
                                onChange={(v) => onTick(r, item.key, v)} />
                              {item.sensitive ? <TriangleAlert size={11} aria-label="Sensitive" className="absolute -right-3.5 -top-1 text-warn" /> : null}
                            </span>
                          ) : <span className="text-ink-3" aria-label={`${r.label}: ${c.label} does not apply`}>–</span>}
                        </td>
                      );
                    })}
                    <td className="px-3 py-2">
                      {other.length ? (
                        <ul className="flex flex-col gap-1">
                          {other.map((k) => {
                            const item = byKey.get(k)!;
                            return (
                              <li key={k}>
                                <label className={`flex items-start gap-2 ${canTick(k) ? "cursor-pointer" : "cursor-not-allowed opacity-70"}`} title={item.help}>
                                  <TriBox state={on(k) ? "all" : "none"} disabled={!canTick(k)} label={`${r.label}: ${item.label}`} title={item.help} onChange={(v) => onTick(r, k, v)} />
                                  <span className="min-w-0 text-small leading-5 text-ink-2">
                                    {item.label}
                                    {item.sensitive ? <TriangleAlert size={11} aria-label="Sensitive" className="ml-1 inline text-warn" /> : null}
                                    {fresh.has(k) ? <> <NewBadge /></> : null}
                                  </span>
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      ) : <span className="text-ink-3">–</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

/** A square tick box that can also show "some" (a dash) and an implied, muted tick. */
function TriBox({ state, disabled, label, title, implied = false, onChange }: {
  state: Tri; disabled: boolean; label: string; title?: string; implied?: boolean; onChange: (v: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = state === "some"; }, [state]);
  return (
    <input
      ref={ref} type="checkbox" className={`qd-tick shrink-0 ${implied ? "qd-tick--implied" : ""}`} aria-label={label} title={title ?? label}
      checked={state === "all"} aria-checked={state === "some" ? "mixed" : state === "all"} disabled={disabled}
      onChange={() => onChange(state !== "all")}
    />
  );
}

function NewBadge() {
  return <span className="inline-flex h-4.5 items-center rounded-full bg-brand px-1.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-on-brand">New</span>;
}

function ScopeCard({ icon: Icon, title, text, checked, onPick, disabled = false }: {
  icon: LucideIcon; title: string; text: ReactNode; checked: boolean; onPick: () => void; disabled?: boolean;
}) {
  return (
    <label className={`flex cursor-pointer items-start gap-3 rounded-control border px-3 py-3 ${checked ? "border-brand bg-brand-subtle" : "border-line hover:bg-hover"} ${disabled ? "cursor-not-allowed opacity-60" : ""}`}>
      <input type="radio" name="scope_choice" className="sr-only" checked={checked} onChange={onPick} disabled={disabled} />
      <span className={`mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full ${checked ? "bg-brand text-on-brand" : "bg-sunken text-ink-3"}`}><Icon size={14} aria-hidden /></span>
      <span className="min-w-0">
        <span className="block text-table font-semibold text-ink">{title}</span>
        <span className="block text-caption text-ink-3">{text}</span>
      </span>
    </label>
  );
}
