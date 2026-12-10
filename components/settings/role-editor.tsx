"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft, BookUser, Building2, Calendar, ChartColumn, Check, DoorOpen, Globe, Lock, MapPin, Megaphone, Route, ScrollText,
  Search, ShieldAlert, SlidersHorizontal, TriangleAlert, Users, type LucideIcon,
} from "lucide-react";
import { deleteRoleAction, saveRoleAction, type ActionState } from "@/app/actions/admin";
import { FormStatus } from "@/components/ui/form-status";
import { createT, type Labels } from "@/lib/labels/format";
import { PERMISSION_NEEDS, withNeeds, withoutDependents, type GroupIcon, type LocationScope } from "@/lib/permissions/groups";
import { MATRIX_ACTIONS, MATRIX_ACTION_LABEL, PERMISSION_MATRIX, VIEW_KEYS, rowKeys } from "@/lib/permissions/matrix";

export interface EditorItem { key: string; label: string; help: string; sensitive: boolean; grantable: boolean }
export interface EditorGroup { id: string; title: string; summary: string; icon: GroupIcon; items: EditorItem[] }
export interface EditorRole {
  id: string | null; name: string; rawName: string; description: string; rawDescription: string;
  tier: number; scope: LocationScope; templateKey: string | null; permissions: string[];
}

const ICONS: Record<GroupIcon, LucideIcon> = {
  calendar: Calendar, "door-open": DoorOpen, megaphone: Megaphone, route: Route, "shield-alert": ShieldAlert, "book-user": BookUser,
  building: Building2, users: Users, sliders: SlidersHorizontal, "chart-column": ChartColumn, "scroll-text": ScrollText,
};

/**
 * The role editor (D-0109, grid D-0140): name and description, where the role applies, and
 * every permission as a module × View / Create / Edit / Remove grid with None / View only /
 * Everything per module. A switch ticks what a permission
 * needs along with it; turning a needed one off turns off what depends on it. The panel
 * on the right says in words what the role can do, and what changed since the last save.
 */
export function RoleEditor({ role, groups, labels, canEdit, canAllScope, people, basedOn }: {
  role: EditorRole;
  groups: EditorGroup[];
  labels: Labels;
  canEdit: boolean;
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
  const [held, setHeld] = useState<Set<string>>(initial);
  const [scope, setScope] = useState<LocationScope>(locked ? "all" : role.scope);
  const [query, setQuery] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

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

  const toggle = (key: string, on: boolean) => {
    if (!editable) return;
    setHeld((h) => new Set(on ? withNeeds([...h, key]) : withoutDependents(h, key)));
  };
  /** None, view only or everything for one module; what the others need comes along. */
  const setGroupLevel = (g: EditorGroup, level: "off" | "view" | "full") => {
    if (!editable) return;
    const keys = g.items.filter((i) => i.grantable).map((i) => i.key);
    const want = level === "full" ? keys : level === "view" ? keys.filter((k) => VIEW_KEYS.has(k)) : [];
    setHeld((h) => {
      let left = [...h];
      for (const k of keys) if (!want.includes(k)) left = withoutDependents(left, k);
      return new Set(withNeeds([...left, ...want]));
    });
  };

  const added = [...held].filter((k) => !initial.has(k));
  const removed = [...initial].filter((k) => !held.has(k));
  const scopeChanged = !locked && scope !== role.scope;
  const dirty = added.length + removed.length > 0 || scopeChanged;
  const q = query.trim().toLowerCase();
  const visible = (i: EditorItem) => (!q || `${i.label} ${i.help} ${i.key}`.toLowerCase().includes(q));
  const sensitiveHeld = allKeys.filter((k) => held.has(k) && byKey.get(k)?.sensitive);

  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/settings/roles" className="qd-btn qd-btn--ghost qd-btn--sm"><ArrowLeft size={16} aria-hidden /> All roles</Link>
        {basedOn ? <span className="text-caption text-ink-3">{basedOn}</span> : null}
      </div>

      <form id="role-form" action={action} className="flex min-w-0 flex-col gap-4">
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

        <section className="rounded-panel border border-line bg-surface">
          <div className="grid grid-cols-1 gap-4 p-4 tablet:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
            <label className="qd-field">
              <span className="qd-label">Role name</span>
              <input name="name" className="qd-input" defaultValue={role.name} required minLength={2} maxLength={60} disabled={!editable} autoFocus={!role.id} />
            </label>
            <label className="qd-field">
              <span className="qd-label">What this role is for</span>
              <input name="description" className="qd-input" defaultValue={role.description} maxLength={300} disabled={!editable} placeholder={t("For example: books and checks in at one {location}")} />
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
        </section>

        {locked ? (
          <p className="flex items-center gap-2 rounded-panel border border-line bg-sunken px-4 py-3 text-table text-ink-2">
            <Lock size={16} aria-hidden /> The super admin holds every permission at every {t.word("location")} and cannot be changed.
          </p>
        ) : null}

        <div className="grid grid-cols-1 items-start gap-4 @5xl:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2 rounded-panel border border-line bg-surface px-3 py-2">
              <Search size={16} aria-hidden className="text-ink-3" />
              <input
                type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a permission"
                aria-label="Find a permission" className="h-8 min-w-0 flex-1 bg-transparent text-table outline-none"
              />
            </div>

            {groups.map((g) => {
              const rows = (PERMISSION_MATRIX[g.id] ?? []).filter((r) => rowKeys(r).some((k) => byKey.has(k) && visible(byKey.get(k)!)));
              if (!rows.length) return null;
              const n = g.items.filter((i) => held.has(i.key)).length;
              const viewKeys = g.items.filter((i) => VIEW_KEYS.has(i.key)).map((i) => i.key);
              const level = n === 0 ? "off" : n === g.items.length ? "full" : viewKeys.length && n === viewKeys.length && viewKeys.every((k) => held.has(k)) ? "view" : "custom";
              const Icon = ICONS[g.icon];
              return (
                <section key={g.id} className="rounded-panel border border-line bg-surface" aria-labelledby={`grp-${g.id}`}>
                  <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
                    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-control bg-brand-subtle text-brand-text"><Icon size={16} aria-hidden /></span>
                    <div className="min-w-0 flex-1">
                      <h3 id={`grp-${g.id}`} className="text-h3 font-semibold text-ink">{g.title}</h3>
                      <p className="text-caption text-ink-3">{g.summary}</p>
                    </div>
                    <div className="qd-seg" role="group" aria-label={`Access to ${g.title}`}>
                      <button type="button" disabled={!editable} className={level === "off" ? "is-active" : ""} onClick={() => setGroupLevel(g, "off")}>None</button>
                      {viewKeys.length ? <button type="button" disabled={!editable} className={level === "view" ? "is-active" : ""} onClick={() => setGroupLevel(g, "view")}>View only</button> : null}
                      <button type="button" disabled={!editable} className={level === "full" ? "is-active" : ""} onClick={() => setGroupLevel(g, "full")}>Everything</button>
                      {level === "custom" ? <span className="inline-flex items-center px-2 text-caption font-semibold text-brand-text">Custom · {n}/{g.items.length}</span> : null}
                    </div>
                  </header>
                  <div role="table" aria-labelledby={`grp-${g.id}`} className="text-table">
                    <div role="row" className="hidden grid-cols-[minmax(0,1fr)_repeat(4,4.5rem)] items-center gap-2 border-b border-line bg-sunken px-4 py-1.5 text-caption font-semibold text-ink-3 tablet:grid">
                      <span role="columnheader">What</span>
                      {MATRIX_ACTIONS.map((a) => <span key={a} role="columnheader" className="text-center">{MATRIX_ACTION_LABEL[a]}</span>)}
                    </div>
                    {rows.map((r) => {
                      const extras = (r.extras ?? []).filter((k) => byKey.has(k));
                      return (
                        <div key={r.label} role="row" className="border-b border-line px-4 py-2.5 last:border-0">
                          <div className="grid grid-cols-[minmax(0,1fr)_repeat(4,4.5rem)] items-center gap-2">
                            <span role="rowheader" className="min-w-0 font-semibold text-ink">{t(r.label)}</span>
                            {MATRIX_ACTIONS.map((a) => {
                              const k = r[a];
                              const item = k ? byKey.get(k) : undefined;
                              return (
                                <span key={a} role="cell" className="flex flex-col items-center gap-0.5">
                                  <span className="text-caption text-ink-4 tablet:hidden">{MATRIX_ACTION_LABEL[a]}</span>
                                  {item ? <Cell item={item} on={held.has(item.key)} editable={editable} onChange={(v) => toggle(item.key, v)} label={`${t(r.label)}: ${MATRIX_ACTION_LABEL[a]}`} /> : <span className="text-ink-4" aria-label="Not used">·</span>}
                                </span>
                              );
                            })}
                          </div>
                          {extras.length ? (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {extras.map((k) => {
                                const item = byKey.get(k)!;
                                const on = held.has(k);
                                return (
                                  <button
                                    key={k} type="button" role="switch" aria-checked={on} title={item.help}
                                    disabled={!editable || (!item.grantable && !on)} onClick={() => toggle(k, !on)}
                                    className={`inline-flex h-7 items-center gap-1.5 rounded-full border pl-1 pr-2.5 text-caption disabled:cursor-not-allowed disabled:opacity-60 ${on ? "border-brand bg-brand-subtle font-semibold text-brand-text" : "border-line text-ink-2 hover:bg-hover"}`}
                                  >
                                    <span className={`qd-switch block scale-75 ${on ? "is-on" : ""}`} aria-hidden />
                                    {item.label}
                                    {item.sensitive ? <TriangleAlert size={12} aria-label="Sensitive" className="text-warn" /> : null}
                                  </button>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
            {groups.every((g) => !g.items.some(visible)) ? (
              <p className="rounded-panel border border-line bg-surface px-4 py-8 text-center text-table text-ink-3">No permission matches.</p>
            ) : null}
            {!locked ? <p className="text-caption text-ink-4">Hover a switch to see what it allows. Turning one on also turns on what it needs; a warning sign marks the ones the owner watches.</p> : null}
          </div>

          <aside className="flex min-w-0 flex-col gap-3 @5xl:sticky @5xl:top-4">
            <section className="rounded-panel border border-line bg-surface">
              <div className="border-b border-line px-4 py-3">
                <h3 className="text-h3 font-semibold text-ink">What this role can do</h3>
                <p className="text-caption text-ink-3">{people.length ? `${people.length} ${people.length === 1 ? t.word("user") : t.word("user", true)} on this role` : t("No {user_plural} on this role yet")}</p>
              </div>
              <div className="flex flex-col gap-3 p-4">
                <div className="flex items-baseline gap-2">
                  <span className="figures text-fig-m font-bold text-ink">{held.size}</span>
                  <span className="text-small text-ink-3">of {allKeys.length} permissions</span>
                </div>
                <div className="qd-meter" aria-hidden><span style={{ width: `${Math.round((held.size / allKeys.length) * 100)}%` }} /></div>
                <p className="flex items-start gap-2 text-small text-ink-2">
                  {scope === "all" ? <Globe size={14} aria-hidden className="mt-0.5 shrink-0" /> : <MapPin size={14} aria-hidden className="mt-0.5 shrink-0" />}
                  {scope === "all" ? t("Works at every {location}.") : t("Works only at their own {location_plural}.")}
                </p>
              </div>
            </section>

            {sensitiveHeld.length ? (
              <section className="rounded-panel border border-line bg-surface">
                <div className="flex items-center gap-2 border-b border-line px-4 py-3">
                  <TriangleAlert size={16} aria-hidden className="text-warn" />
                  <h3 className="text-h3 font-semibold text-ink">Watch list</h3>
                  <span className="figures ml-auto text-caption text-ink-3">{sensitiveHeld.length}</span>
                </div>
                <ul className="flex flex-col gap-1 p-4 text-small text-ink-2">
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
      </form>

      {editable ? (
        <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-3 rounded-panel border border-line bg-surface px-4 py-3 shadow-dialog">
          <div className="min-w-0 flex-1 text-small">
            {dirty ? (
              <span className="text-ink-2">
                <span className="font-semibold text-ink">Not saved:</span>{" "}
                {[added.length ? `${added.length} added` : "", removed.length ? `${removed.length} removed` : "", scopeChanged ? "where it applies changed" : ""].filter(Boolean).join(", ")}
              </span>
            ) : role.id ? <span className="inline-flex items-center gap-1 text-ink-3"><Check size={14} aria-hidden /> All changes saved</span> : <span className="text-ink-3">Name the role and pick what it may do.</span>}
            <FormStatus state={state} savedText="Role saved. Everyone on it has the new access from their next page." />
            <FormStatus state={delState} />
          </div>
          {role.id ? (
            confirmDelete ? (
              <form action={delAction} className="flex items-center gap-2">
                <input type="hidden" name="id" value={role.id} />
                <span className="text-small text-ink-2">{t("Mark this role inactive? It leaves the role list and stays on the history of {user_plural} who had it.")}</span>
                <button type="submit" className="qd-btn qd-btn--danger qd-btn--sm" disabled={deleting}>Mark inactive</button>
                <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setConfirmDelete(false)}>Keep</button>
              </form>
            ) : <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setConfirmDelete(true)} disabled={people.length > 0} title={people.length ? t("Move its {user_plural} to another role first") : undefined}>Mark inactive</button>
          ) : null}
          <button type="button" className="qd-btn qd-btn--secondary" disabled={!dirty} onClick={() => { setHeld(new Set(initial)); setScope(role.scope); }}>Undo changes</button>
          <button type="submit" form="role-form" className="qd-btn qd-btn--primary" disabled={pending || (!dirty && !!role.id)}>{role.id ? "Save role" : "Create role"}</button>
        </div>
      ) : null}
    </div>
  );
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

function Cell({ item, on, editable, onChange, label }: { item: EditorItem; on: boolean; editable: boolean; onChange: (v: boolean) => void; label: string }) {
  const needs = (PERMISSION_NEEDS[item.key] ?? []).length ? " Turning it on also turns on what it needs." : "";
  const cannot = !item.grantable ? " You do not hold this yourself, so you cannot give it." : "";
  return (
    <span className="relative inline-flex">
      <button
        type="button" role="switch" aria-checked={on} aria-label={label} title={`${item.label}. ${item.help}${needs}${cannot}`}
        disabled={!editable || (!item.grantable && !on)} onClick={() => onChange(!on)}
        className="rounded-full disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className={`qd-switch block ${on ? "is-on" : ""}`} />
      </button>
      {item.sensitive ? <TriangleAlert size={11} aria-label="Sensitive" className="absolute -right-3.5 -top-1 text-warn" /> : null}
    </span>
  );
}
