"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft, BookUser, Building2, Calendar, ChartColumn, Check, DoorOpen, Globe, Lock, MapPin, Megaphone, Route, ScrollText,
  Search, ShieldAlert, SlidersHorizontal, TriangleAlert, Users, type LucideIcon,
} from "lucide-react";
import { deleteRoleAction, saveRoleAction, type ActionState } from "@/app/actions/admin";
import { FormStatus } from "@/components/ui/form-status";
import { createT, type Labels } from "@/lib/labels/format";
import { PERMISSION_NEEDS, withNeeds, withoutDependents, type GroupIcon, type LocationScope } from "@/lib/permissions/groups";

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
 * The role editor (D-0109): name and description, where the role applies, and every
 * permission grouped by area with a plain explanation. A switch ticks what a permission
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
  const [onlyHeld, setOnlyHeld] = useState(false);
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
  const setGroup = (g: EditorGroup, on: boolean) => {
    if (!editable) return;
    const keys = g.items.filter((i) => i.grantable).map((i) => i.key);
    setHeld((h) => {
      if (on) return new Set(withNeeds([...h, ...keys]));
      let left = [...h];
      for (const k of keys) left = withoutDependents(left, k);
      return new Set(left);
    });
  };

  const added = [...held].filter((k) => !initial.has(k));
  const removed = [...initial].filter((k) => !held.has(k));
  const scopeChanged = !locked && scope !== role.scope;
  const dirty = added.length + removed.length > 0 || scopeChanged;
  const q = query.trim().toLowerCase();
  const visible = (i: EditorItem) => (!onlyHeld || held.has(i.key)) && (!q || `${i.label} ${i.help} ${i.key}`.toLowerCase().includes(q));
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
              <div className="qd-seg" role="group" aria-label="Show">
                <button type="button" className={onlyHeld ? "" : "is-active"} onClick={() => setOnlyHeld(false)}>All</button>
                <button type="button" className={onlyHeld ? "is-active" : ""} onClick={() => setOnlyHeld(true)}>Granted</button>
              </div>
            </div>

            {groups.map((g) => {
              const items = g.items.filter(visible);
              if (!items.length) return null;
              const n = g.items.filter((i) => held.has(i.key)).length;
              const Icon = ICONS[g.icon];
              return (
                <section key={g.id} className="rounded-panel border border-line bg-surface" aria-labelledby={`grp-${g.id}`}>
                  <header className="flex items-start gap-3 border-b border-line px-4 py-3">
                    <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-control bg-brand-subtle text-brand-text"><Icon size={16} aria-hidden /></span>
                    <div className="min-w-0 flex-1">
                      <h3 id={`grp-${g.id}`} className="text-h3 font-semibold text-ink">{g.title}</h3>
                      <p className="text-caption text-ink-3">{g.summary}</p>
                    </div>
                    <span className={`figures mt-1 shrink-0 text-caption font-semibold ${n ? "text-brand-text" : "text-ink-4"}`}>{n} of {g.items.length}</span>
                    <GroupBox
                      checked={n === g.items.length} mixed={n > 0 && n < g.items.length} disabled={!editable}
                      onChange={(on) => setGroup(g, on)} label={`All of ${g.title}`}
                    />
                  </header>
                  <ul>
                    {items.map((i) => {
                      const on = held.has(i.key);
                      const needs = (PERMISSION_NEEDS[i.key] ?? []).map((k) => byKey.get(k)?.label ?? k);
                      return (
                        <li key={i.key} className={`flex items-start gap-3 border-b border-line px-4 py-3 last:border-0 ${on ? "" : "text-ink-2"}`}>
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-table font-semibold text-ink">
                              {i.label}
                              {i.sensitive ? <span className="inline-flex h-5 items-center gap-1 rounded-full bg-warn-bg px-2 text-caption font-semibold text-warn"><TriangleAlert size={12} aria-hidden />Sensitive</span> : null}
                            </p>
                            <p className="text-small text-ink-3">{i.help}</p>
                            {needs.length ? <p className="mt-0.5 text-caption text-ink-4">Also turns on: {needs.join(", ")}</p> : null}
                            {!i.grantable && !locked ? <p className="mt-0.5 text-caption text-ink-4">You do not hold this yourself, so you cannot give it.</p> : null}
                          </div>
                          <Switch on={on} disabled={!editable || (!i.grantable && !on)} onChange={(v) => toggle(i.key, v)} label={i.label} />
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
            {groups.every((g) => !g.items.some(visible)) ? (
              <p className="rounded-panel border border-line bg-surface px-4 py-8 text-center text-table text-ink-3">No permission matches.</p>
            ) : null}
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
                <ul className="flex flex-col gap-2">
                  {groups.map((g) => {
                    const mine = g.items.filter((i) => held.has(i.key));
                    return (
                      <li key={g.id} className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-2 text-small">
                          <span className={`min-w-0 flex-1 truncate ${mine.length ? "font-semibold text-ink" : "text-ink-4"}`}>{g.title}</span>
                          <span className="figures text-caption text-ink-3">{mine.length}/{g.items.length}</span>
                        </div>
                        {mine.length ? (
                          <p className="text-caption text-ink-3">
                            {mine.length === g.items.length ? "Everything" : mine.slice(0, 3).map((i) => i.label).join(" · ") + (mine.length > 3 ? ` · and ${mine.length - 3} more` : "")}
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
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
                <span className="text-small text-ink-2">Delete this role?</span>
                <button type="submit" className="qd-btn qd-btn--danger qd-btn--sm" disabled={deleting}>Delete</button>
                <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setConfirmDelete(false)}>Keep</button>
              </form>
            ) : <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setConfirmDelete(true)} disabled={people.length > 0} title={people.length ? t("Move its {user_plural} to another role first") : undefined}>Delete role</button>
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

function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled: boolean; label: string }) {
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className="mt-0.5 shrink-0 rounded-full disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span className={`qd-switch block ${on ? "is-on" : ""}`} />
    </button>
  );
}

function GroupBox({ checked, mixed, disabled, onChange, label }: { checked: boolean; mixed: boolean; disabled: boolean; onChange: (on: boolean) => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = mixed; }, [mixed]);
  return (
    <label className="qd-check mt-1 shrink-0 text-caption text-ink-3">
      <input ref={ref} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      All
    </label>
  );
}
