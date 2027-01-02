"use client";

import { startTransition, useActionState, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft, ArrowRight, BookUser, Building2, Calendar, ChartColumn, Check, DoorOpen, Globe, House, KeyRound, Lock, MapPin,
  Megaphone, Route, ScrollText, ShieldAlert, SlidersHorizontal, TriangleAlert, UserCog, UserRound, Users, type LucideIcon,
} from "lucide-react";
import { forceResetAction, inviteLinkAction, saveUserAction, setUserPasswordAction, setUserStatusAction, type ActionState } from "@/lib/admin/actions";
import { PasswordFields } from "@/components/settings/password-fields";
import { FirstPassword, InviteLinkPanel } from "@/components/settings/invite-link";
import { SuperAdminHandover } from "@/components/settings/super-admin-handover";
import { UsernameField } from "@/components/settings/username-field";
import { Field, TextInput } from "@/components/ui/field";
import { SettingToggle } from "@/components/settings/fields";
import { ResetTwoFactor, UserTwoFactorFields } from "./user-two-factor";
import { FreshStep } from "@/components/auth/second-step-form";
import { FormStatus } from "@/components/ui/form-status";
import { IdLine } from "@/components/ui/id-line";
import { PhoneInput } from "@/components/ui/phone-input";
import { NameFields } from "@/components/people/name-fields";
import { SideSheet } from "@/components/ui/side-sheet";
import { numbered, orLineLostAdding } from "@/lib/ui/submit";
import { createT, type Labels } from "@/lib/labels/format";
import { optionsFor, startPage, type LandingOption } from "@/lib/nav/landing";
import type { GroupIcon, LocationScope } from "@/lib/permissions/groups";

export interface UserSheetUser {
  id: string; username: string; full_name: string; first_name: string | null; last_name: string | null; preferred_name: string | null; email: string; phone: string | null; employee_id: string | null;
  role_id: string; status: string; landing_page: string | null; location_ids: string[];
  two_factor_on?: boolean; two_factor_locked?: boolean; user_number?: string | null;
  /** Modules switched off for them, per {location} id (D-0150). */
  exclusions: Record<string, string[]>;
  /** Waiting areas they run as a queue operator. */
  hall_ids: string[];
  /** Calls out of order although their role does not give it (05 #58). */
  out_of_order: boolean;
}
export interface SheetRole { id: string; name: string; tier: number; scope: LocationScope; permissions: string[]; twoFactor?: "off" | "optional" | "mandatory" }
export interface SheetGroup { id: string; title: string; summary: string; icon: GroupIcon; module: boolean; items: { key: string; label: string; sensitive: boolean }[] }
export interface SheetDesk { id: string; name: string; type: string; location_id: string; assignees: string[] }
export interface SheetHall { id: string; name: string; location_id: string }

interface Props {
  user: UserSheetUser | null;
  roles: SheetRole[];
  groups: SheetGroup[];
  locations: { id: string; code: string; name: string }[];
  desks: SheetDesk[];
  halls: SheetHall[];
  landing: LandingOption[];
  labels: Labels;
  countryCode: string;
  canEdit: boolean;
  canStatus: boolean;
  canLanding: boolean;
  canAllScope: boolean;
  isSuperAdmin: boolean;
  /** Not for oneself, nor for someone with more rights. */
  canResetTwoFactor?: boolean;
  /** v6.1 §5.2 limits on the person using the sheet. */
  noAdminSetPassword: boolean;
  noSkipForcedChange: boolean;
  /** Why nothing can be changed here, when that is about the person and not the viewer. */
  viewOnly?: string;
  triggerLabel: string;
  triggerClass: string;
  /** The button was pressed before this form had loaded. */
  startOpen?: boolean;
  title: string;
}

const ICONS: Record<GroupIcon, LucideIcon> = {
  calendar: Calendar, "door-open": DoorOpen, megaphone: Megaphone, route: Route, "shield-alert": ShieldAlert, "book-user": BookUser,
  building: Building2, users: Users, sliders: SlidersHorizontal, "chart-column": ChartColumn, "scroll-text": ScrollText,
};
const DESK_ORDER = ["front_desk", "service", "touchpoint", "pipeline"] as const;
const DESK_TITLES: Record<(typeof DESK_ORDER)[number], string> = {
  front_desk: "{Counter_type.front_desk_plural}", service: "{Counter_type.service_plural}",
  touchpoint: "{Counter_type.touchpoint_plural}", pipeline: "{Counter_type.pipeline_plural}",
};
const newCid = () => crypto.randomUUID();
const GROUP_ORDER: LandingOption["group"][] = ["Main", "Workspaces", "Reports", "Settings", "Personal"];
type Step = "details" | "where" | "modules" | "signin";

const freshCids = () => ({ save: newCid(), active: newCid(), suspended: newCid(), deactivated: newCid(), reset: newCid(), password: newCid(), rename: newCid() });

/**
 * Add or edit one user (D-0138), in four steps:
 * 1. Details: who they are and their role (the role decides what they may do inside a module).
 * 2. Where: their {location_plural}, and in each the desks and {hall_plural} they work.
 * 3. Modules: which areas are switched on for them. A module only switches on what the
 *    role already allows; it never adds to it.
 * 4. Sign-in: password (when adding), start page and account actions.
 */
export function UserSheet(p: Props) {
  const t = createT(p.labels);
  const u = p.user;
  const [open, setOpen] = useState(p.startOpen ?? false);
  const [step, setStep] = useState<Step>("details");
  const [roleId, setRoleId] = useState(u?.role_id ?? "");
  const initialLocs = u ? u.location_ids : p.locations.length === 1 ? [p.locations[0]!.id] : [];
  const [locIds, setLocIds] = useState<string[]>(initialLocs);
  const [deskIds, setDeskIds] = useState<string[]>(u ? p.desks.filter((d) => d.assignees.includes(u.id)).map((d) => d.id) : []);
  const [hallIds, setHallIds] = useState<string[]>(u?.hall_ids ?? []);
  const [excl, setExcl] = useState<Record<string, string[]>>(u ? u.exclusions : {});
  const [landing, setLanding] = useState(u?.landing_page ?? "");
  const [cids, setCids] = useState<Record<string, string>>(() => (p.startOpen ? freshCids() : {}));
  const [newLink, setNewLink] = useState<{ link: string; name?: string } | null>(null);
  /** The user was added, but something of them was refused: that is finished from the list, not added again. */
  const [half, setHalf] = useState(false);
  /** Making two-factor weaker for oneself waits for a fresh code; then the same save is sent again (D-0287). */
  const sent = useRef<FormData | null>(null);
  const [numberOf] = useState(numbered);
  /** Changed after a refusal: a save of its own, or the server would answer with the first one and drop the change. */
  const renumber = (f: FormData) => {
    const was = f.get("cid"), save = numberOf(f);
    if (save === was) return;
    const rename = newCid();
    f.set("cid_rename", rename);
    setCids((c) => ({ ...c, save, rename }));
  };
  const [answer, action, pending] = useActionState(async (prev: ActionState, f: FormData) => {
    sent.current = f;
    const r = await orLineLostAdding(saveUserAction)(prev, f);
    // A new user with an invite link stays open on the link, which is shown only once.
    if (r.ok && !u && !r.link) setOpen(false);
    if (r.ok && !u && r.link) setNewLink({ link: r.link, name: r.linkFor });
    if (r.ok) setCids((c) => ({ ...c, save: newCid(), rename: newCid() }));
    if (!r.ok && !u && r.id) setHalf(true);
    return r;
  }, {} as ActionState);
  /** What an earlier opening of this form was told is not said again in a new one. */
  const [old, setOld] = useState<ActionState | null>(null);
  const state: ActionState = answer === old ? {} : answer;
  const [statusState, statusAction] = useActionState(setUserStatusAction, {} as ActionState);
  const [inviteState, inviteAction, invitePending] = useActionState(inviteLinkAction, {} as ActionState);
  const [resetState, resetAction] = useActionState(forceResetAction, {} as ActionState);
  const [pwOpen, setPwOpen] = useState(false);
  const [pwState, pwAction, pwPending] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await setUserPasswordAction(prev, f);
    if (r.ok) { setPwOpen(false); setCids((c) => ({ ...c, password: newCid() })); }
    return r;
  }, {} as ActionState);

  const role = p.roles.find((r) => r.id === roleId) ?? null;
  const everywhere = !!role && (role.tier === 1 || role.scope === "all");
  const held = useMemo(() => new Set(role ? (role.tier === 1 ? p.groups.flatMap((g) => g.items.map((i) => i.key)) : role.permissions) : []), [role, p.groups]);
  const moduleGroups = p.groups.filter((g) => g.module);
  const roleGroups = p.groups.filter((g) => !g.module);
  const effectiveLocs = everywhere ? p.locations.map((l) => l.id) : locIds;
  // A module is on at a {location} unless unticked there (v4.1 §6.4, D-0150); for the start
  // page it counts as on when it is on at one or more of their {location_plural}.
  const isOn = (loc: string, mod: string) => !(excl[loc] ?? []).includes(mod);
  const onSet = new Set(moduleGroups.filter((g) => effectiveLocs.some((l) => isOn(l, g.id))).map((g) => g.id));
  const effective = role?.tier === 1 ? held
    : new Set([...held].filter((k) => p.groups.some((g) => (!g.module || onSet.has(g.id)) && g.items.some((i) => i.key === k))));
  const setOn = (loc: string, mod: string, on: boolean) => setExcl((x) => ({ ...x, [loc]: on ? (x[loc] ?? []).filter((m) => m !== mod) : [...new Set([...(x[loc] ?? []), mod])] }));
  const choices = role ? optionsFor(p.landing, { userId: u?.id ?? null, permissions: [...effective], isSuperAdmin: role.tier === 1, locationIds: effectiveLocs }) : [];
  const landingOk = !landing || choices.some((c) => c.path === landing);
  const landingLabel = (path: string) => {
    const o = p.landing.find((x) => x.path === path);
    return o ? `${o.label}${o.detail ? ` · ${o.detail}` : ""}` : path;
  };
  const myDesks = p.desks.filter((d) => deskIds.includes(d.id) && locIds.includes(d.location_id));
  const usual = startPage({ isSuperAdmin: role?.tier === 1, locationCount: effectiveLocs.length });
  const auto = !role ? "" : usual === "/all" ? "Central dashboard" : usual === "/today" ? "Today"
    : myDesks.length === 1 ? myDesks[0]!.name : myDesks.length > 1 ? t("Pick a {counter} each day")
    : effective.has("reports.view") ? "Today" : "My profile";
  // The Super Admin role is given only through Make Super Admin (v4.1 §5.6, D-0149).
  const roleOptions = p.roles.filter((r) => r.tier === 2 || r.id === u?.role_id);
  const steps: { id: Step; label: string; icon: LucideIcon }[] = [
    { id: "details", label: "Details", icon: UserRound },
    { id: "where", label: "Where they work", icon: MapPin },
    { id: "modules", label: "Modules", icon: ShieldAlert },
    { id: "signin", label: "Sign-in", icon: KeyRound },
  ];
  const stepIndex = steps.findIndex((s) => s.id === step);
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));
  const formId = `user-${u?.id ?? "new"}`;
  const editable = p.canEdit || !u;
  const wasSuperAdmin = !!u && p.roles.find((r) => r.id === u.role_id)?.tier === 1;
  const emailFixed = !!u && (!p.isSuperAdmin || wasSuperAdmin);

  const reset = () => {
    setCids(freshCids());
    setRoleId(u?.role_id ?? ""); setLocIds(initialLocs); setExcl(u ? u.exclusions : {});
    setDeskIds(u ? p.desks.filter((d) => d.assignees.includes(u.id)).map((d) => d.id) : []); setHallIds(u?.hall_ids ?? []);
    setLanding(u?.landing_page ?? ""); setStep("details"); setPwOpen(false); setNewLink(null); setHalf(false); setOld(answer); setOpen(true);
  };

  return (
    <>
      <button type="button" className={p.triggerClass} autoFocus={p.startOpen} onClick={reset}>{p.triggerLabel}</button>
      <SideSheet
        open={open}
        wide
        onClose={() => setOpen(false)}
        title={p.title}
        footer={
          <>
            <span className="mr-auto self-center"><FormStatus state={state} /></span>
            {stepIndex > 0 ? (
              <button type="button" className="qd-btn qd-btn--ghost" onClick={() => setStep(steps[stepIndex - 1]!.id)}><ArrowLeft size={16} aria-hidden />Back</button>
            ) : <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOpen(false)}>{half ? "Close" : "Cancel"}</button>}
            {stepIndex < steps.length - 1 ? (
              <button type="button" className={`qd-btn ${u ? "qd-btn--secondary" : "qd-btn--primary"}`} onClick={() => setStep(steps[stepIndex + 1]!.id)}>Next<ArrowRight size={16} aria-hidden /></button>
            ) : null}
            {editable && (u || stepIndex === steps.length - 1) && !newLink && !half ? (
              <button type="submit" form={formId} className="qd-btn qd-btn--primary" disabled={pending}>{u ? "Save" : t("Add {user}")}</button>
            ) : null}
          </>
        }
      >
        {p.viewOnly ? <p className="mb-5 flex items-center gap-2 rounded-control bg-sunken px-3 py-2 text-small text-ink-2"><Lock size={14} aria-hidden />{p.viewOnly}</p> : null}
        {half ? <p className="qd-banner qd-banner--warn mb-5" role="status">{t("The {user} is added, but not finished: part of this form was refused. Close it, open them in the list and finish it there.")}</p> : null}
        {newLink ? <div className="mb-5"><InviteLinkPanel link={newLink.link} name={newLink.name} /></div> : null}
        {state.code === "second_step_needed" ? (
          <div className="mb-5"><FreshStep key={state.at} why="This makes signing in to your own account weaker, so it needs a fresh code from you." onDone={() => startTransition(() => { if (sent.current) action(sent.current); })} /></div>
        ) : null}
        <ol className="mb-5 grid grid-cols-4 gap-2" aria-label="Steps" hidden={!!newLink}>
          {steps.map((s, i) => {
            const Icon = s.icon;
            const active = s.id === step;
            const done = i < stepIndex;
            return (
              <li key={s.id}>
                <button
                  type="button" onClick={() => setStep(s.id)} aria-current={active ? "step" : undefined}
                  className={`flex w-full items-center gap-2 rounded-control border px-3 py-2 text-left text-small transition-colors ${active ? "border-brand bg-brand-subtle font-semibold text-brand-text" : "border-line text-ink-2 hover:bg-sunken"}`}
                >
                  <span className={`flex size-6 shrink-0 items-center justify-center rounded-full text-caption ${active ? "bg-brand text-on-brand" : done ? "bg-ok-bg text-ok" : "bg-sunken text-ink-3"}`}>
                    {done ? <Check size={13} aria-hidden /> : <Icon size={13} aria-hidden />}
                  </span>
                  <span className="min-w-0 truncate">{s.label}</span>
                </button>
              </li>
            );
          })}
        </ol>

        <form
          id={formId}
          // Submitted by hand, not with action={...}: React resets a form after its action,
          // which moved the role and {location_plural} on screen away from the state (D-0136).
          onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); renumber(fd); startTransition(() => action(fd)); }}
          onInvalidCapture={(e) => { if (!(e.target as HTMLElement).closest?.("[data-step='signin']")) setStep("details"); }}
          className="flex flex-col gap-4"
          hidden={!!newLink}
        >
          <input type="hidden" name="cid" value={cids.save ?? ""} />
          {u ? <input type="hidden" name="id" value={u.id} /> : null}
          {u ? <input type="hidden" name="cid_rename" value={cids.rename ?? ""} /> : null}

          {/* ------------------------------------------------ 1. Details */}
          <div hidden={step !== "details"} className="flex flex-col gap-4">
            <div className="grid gap-4 tablet:grid-cols-2">
              <NameFields of={u} error={state} />
              <UsernameField key={`${u?.id ?? "new"}-${u?.username ?? ""}`} was={u?.username} disabled={!!u && !p.canEdit} error={state.field === "username" ? state.error : undefined} />
              <Field label="Sign-in email" help={!u || !emailFixed ? undefined : wasSuperAdmin ? "Fixed for a Super Admin. To hand over, make someone else Super Admin." : "Only a Super Admin can change the email."}>
                <TextInput name="email" type="email" defaultValue={u?.email} required disabled={emailFixed} />
              </Field>
              {u && emailFixed ? <input type="hidden" name="email" value={u.email} /> : null}
              <Field label="Employee ID (optional)"><TextInput name="employee_id" defaultValue={u?.employee_id ?? ""} maxLength={30} className="figures" /></Field>
            </div>
            <Field label="Phone (optional)"><PhoneInput defaultValue={u?.phone} defaultCode={p.countryCode} /></Field>
            <IdLine label={t("{User} ID")} value={u?.user_number} />

            <fieldset className="flex flex-col gap-2">
              <legend className="qd-label mb-1">Role</legend>
              <p className="qd-help -mt-1">The role decides what they may do inside each module.</p>
              <div className="grid gap-2 tablet:grid-cols-2">
                {roleOptions.map((r) => {
                  const lockedOut = r.scope === "all" && !p.canAllScope && r.id !== u?.role_id;
                  const picked = r.id === roleId;
                  return (
                    <label key={r.id} className={`flex cursor-pointer items-start gap-3 rounded-control border p-3 transition-colors ${picked ? "border-brand bg-brand-subtle" : "border-line hover:bg-sunken"} ${lockedOut ? "pointer-events-none opacity-50" : ""}`}>
                      <input type="radio" name="role_id" value={r.id} checked={picked} onChange={() => setRoleId(r.id)} disabled={lockedOut || (!!u && !p.canEdit)} required className="mt-1" />
                      <span className="min-w-0">
                        <span className="block font-semibold text-ink">{r.name}</span>
                        <span className="flex items-center gap-1 text-caption text-ink-3">
                          {r.tier === 1 ? "Everything, everywhere" : <>{r.permissions.length} permissions · {r.scope === "all" ? <><Globe size={11} aria-hidden />{t("every {location}")}</> : t("their own {location_plural}")}</>}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            {!u ? (
              <p className="flex items-center gap-2 text-caption text-ink-3"><KeyRound size={13} aria-hidden />The password is set on the Sign-in step.</p>
            ) : null}
          </div>

          {/* ------------------------------------------------ 2. Where they work */}
          <div hidden={step !== "where"} className="flex flex-col gap-3">
            {everywhere ? (
              <p className="flex items-center gap-2 rounded-control bg-sunken px-3 py-2 text-small text-ink-2"><Globe size={14} aria-hidden />{t("This role works at every {location}. Switch a {location} on to choose desks there.")}</p>
            ) : (
              <p className="qd-help">{t("Switch on each {location} they work at, then the desks they use there.")}</p>
            )}
            {p.locations.map((l) => {
              const on = locIds.includes(l.id);
              const here = p.desks.filter((d) => d.location_id === l.id);
              const hallsHere = p.halls.filter((h) => h.location_id === l.id);
              const picked = here.filter((d) => deskIds.includes(d.id)).length + hallsHere.filter((h) => hallIds.includes(h.id)).length;
              return (
                <section key={l.id} className={`rounded-panel border transition-colors ${on ? "border-brand/40" : "border-line"}`}>
                  <label className="flex cursor-pointer items-center gap-3 px-4 py-3">
                    <MapPin size={16} aria-hidden className={on ? "text-brand" : "text-ink-4"} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-ink">{l.name}</span>
                      <span className="figures text-caption text-ink-3">{l.code}{on ? ` · ${picked ? `${picked} chosen` : "no desks chosen"}` : ""}</span>
                    </span>
                    <input type="checkbox" name="location_ids" value={l.id} checked={on} disabled={!editable}
                      onChange={(e) => setLocIds((s) => toggle(s, l.id, e.target.checked))} aria-label={l.name} />
                  </label>
                  {on && p.canEdit ? <input type="hidden" name="ws_locs" value={l.id} /> : null}
                  {on ? (
                    <div className="flex flex-col gap-3 border-t border-line px-4 py-3">
                      {DESK_ORDER.map((type) => {
                        const list = here.filter((d) => d.type === type);
                        return list.length ? (
                          <DeskGroup key={type} title={t(DESK_TITLES[type])}>
                            {list.map((d) => {
                              const mine = deskIds.includes(d.id);
                              const others = d.assignees.filter((x) => x !== u?.id).length;
                              return (
                                <ToggleRow key={d.id} label={d.name} name={`ws_${l.id}`} value={d.id} checked={mine} disabled={!p.canEdit}
                                  onChange={(v) => setDeskIds((s) => toggle(s, d.id, v))}
                                  note={mine ? (others ? `With ${others} other${others === 1 ? "" : "s"}` : "Only them") : others ? `${others} assigned` : "Open to everyone now"}
                                  warn={mine && !others && d.assignees.length === 0 ? t("Switching this on makes the {counter} only for the people chosen.") : undefined}
                                />
                              );
                            })}
                          </DeskGroup>
                        ) : null;
                      })}
                      {hallsHere.length ? (
                        <DeskGroup title={t("{Hall_plural} they run as a {queue_operator}")}>
                          {hallsHere.map((h) => (
                            <ToggleRow key={h.id} label={h.name} name={`wh_${l.id}`} value={h.id} checked={hallIds.includes(h.id)} disabled={!p.canEdit}
                              onChange={(v) => setHallIds((s) => toggle(s, h.id, v))} />
                          ))}
                        </DeskGroup>
                      ) : null}
                      {hallsHere.length ? (
                        <p className="qd-help -mt-2">{t("None on means every {hall} here, when the role can run a {queue}.")}</p>
                      ) : null}
                      {!here.length && !hallsHere.length ? <p className="text-small text-ink-3">{t("No {counter_plural} here yet.")}</p> : null}
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>

          {/* ------------------------------------------------ 3. Modules */}
          <div hidden={step !== "modules"} className="flex flex-col gap-3">
            {role?.tier === 1 ? (
              <p className="flex items-center gap-2 rounded-control bg-sunken px-3 py-2 text-small text-ink-2"><ShieldAlert size={14} aria-hidden />The super admin has every module.</p>
            ) : (
              <p className="qd-help">{t("Every area their role allows is on at each of their {location_plural}. Untick an area to switch it off at one {location}. Their role stays the limit.")}</p>
            )}
            {p.canEdit && role?.tier !== 1 ? effectiveLocs.map((l) => <input key={l} type="hidden" name="xmod_locs" value={l} />) : null}
            {!role ? <p className="text-table text-ink-3">Choose a role on the Details step first.</p> : !effectiveLocs.length ? (
              <p className="text-table text-ink-3">{t("Tick their {location_plural} on the Where step first.")}</p>
            ) : (
              <div className="overflow-x-auto rounded-panel border border-line">
                <table className="w-full text-table">
                  <thead>
                    <tr className="border-b border-line bg-sunken text-left text-caption text-ink-3">
                      <th className="px-3 py-2 font-semibold">Module</th>
                      {effectiveLocs.map((l) => {
                        const loc = p.locations.find((x) => x.id === l);
                        return <th key={l} className="px-3 py-2 text-center font-semibold">{loc ? `${loc.code} ${loc.name}` : ""}</th>;
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {moduleGroups.map((g) => {
                      const Icon = ICONS[g.icon];
                      const allowed = g.items.filter((i) => held.has(i.key));
                      const can = allowed.length > 0;
                      return (
                        <tr key={g.id} className="border-b border-line align-top last:border-0">
                          <td className="px-3 py-2">
                            <span className="flex items-start gap-2">
                              <Icon size={16} aria-hidden className={`mt-0.5 shrink-0 ${can ? "text-ink-2" : "text-ink-4"}`} />
                              <span className="min-w-0">
                                <span className={`block font-semibold ${can ? "text-ink" : "text-ink-3"}`}>{g.title}</span>
                                <span className="block text-caption text-ink-3">{can ? allowed.map((i) => i.label).join(", ") : "Their role allows nothing here."}</span>
                              </span>
                            </span>
                          </td>
                          {effectiveLocs.map((l) => (
                            <td key={l} className="px-3 py-2 text-center">
                              {role.tier === 1 ? <Lock size={14} aria-hidden className="mx-auto text-ink-4" /> : (
                                <>
                                  <input type="checkbox" checked={can && isOn(l, g.id)} disabled={!can || !p.canEdit}
                                    onChange={(e) => setOn(l, g.id, e.target.checked)} aria-label={`${g.title}, ${p.locations.find((x) => x.id === l)?.name ?? ""}`}
                                    data-module={g.id} />
                                  {/* What is sent is the exclusions; a module the role cannot use keeps its saved state. */}
                                  {!isOn(l, g.id) ? <input type="hidden" name={`xmod_${l}`} value={g.id} /> : null}
                                </>
                              )}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {/* 05 #58: only for someone who calls on their own {counter} and whose role does not already give it. */}
            {u && p.canEdit && role && role.tier !== 1 && held.has("calls.create") && !held.has("calls.manage") && !held.has("calls.out_of_order") ? (
              <div className="rounded-panel border border-line p-3">
                <SettingToggle name="calls.provider_out_of_order" on={u.out_of_order} label={t("May call any waiting {token}, not only the next one")} />
              </div>
            ) : null}
            {role && roleGroups.some((g) => g.items.some((i) => held.has(i.key))) ? (
              <div className="rounded-panel border border-dashed border-line p-3">
                <p className="flex items-center gap-2 text-small font-semibold text-ink"><Lock size={13} aria-hidden />Always from the role</p>
                <p className="qd-help">Exceptions that show in the data discipline report follow the role only; no module switches them.</p>
                <ul className="mt-2 flex flex-wrap gap-1">
                  {roleGroups.flatMap((g) => g.items.filter((i) => held.has(i.key))).map((i) => (
                    <li key={i.key} className={`inline-flex min-h-5 items-center rounded-full px-2 text-caption ${i.sensitive ? "bg-warn-bg text-warn" : "bg-sunken text-ink-2"}`}>{i.label}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          {/* ------------------------------------------------ 4. Sign-in */}
          <div hidden={step !== "signin"} data-step="signin" className="flex flex-col gap-4">
            {!u ? (
              <section className="flex flex-col gap-3 rounded-panel border border-line p-4">
                <h3 className="flex items-center gap-2 text-h3 font-semibold"><KeyRound size={16} aria-hidden className="text-ink-3" />Password</h3>
                <FirstPassword error={state.field === "password" ? state.error : undefined} noAdminSet={p.noAdminSetPassword} lockForce={p.noSkipForcedChange} />
              </section>
            ) : null}
            <UserTwoFactorFields mode={role?.twoFactor} on={!!u?.two_factor_on} locked={!!u?.two_factor_locked} disabled={!!u && !p.canEdit} />
            <section className="flex flex-col gap-2 rounded-panel border border-line p-4">
              <h3 className="flex items-center gap-2 text-h3 font-semibold"><House size={16} aria-hidden className="text-ink-3" />Start page</h3>
              {p.canLanding ? (
                <>
                  <select name="landing_page" value={landingOk ? landing : ""} onChange={(e) => setLanding(e.target.value)} className="qd-select" disabled={!role} aria-label="Start page">
                    <option value="">Automatic{auto ? ` (now: ${auto})` : ""}</option>
                    {GROUP_ORDER.map((g) => {
                      const list = choices.filter((c) => c.group === g);
                      return list.length ? (
                        <optgroup key={g} label={g}>
                          {list.map((c) => <option key={c.path} value={c.path}>{c.label}{c.detail && c.group !== "Settings" ? ` · ${c.detail}` : ""}</option>)}
                        </optgroup>
                      ) : null;
                    })}
                  </select>
                  <p className="qd-help">{role ? `Opens after signing in. Only pages they can open are listed (${choices.length}).` : "Choose a role first."}</p>
                  {!landingOk ? (
                    <p className="flex items-start gap-2 text-caption text-warn">
                      <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
                      {`"${landingLabel(landing)}" is not open to them, so it goes back to automatic when you save.`}
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="text-table text-ink-2">{landing ? landingLabel(landing) : `Automatic${auto ? ` (${auto})` : ""}`}</p>
              )}
            </section>
          </div>
        </form>

        {u && step === "signin" && (p.canStatus || p.canEdit || p.canResetTwoFactor) ? (
          <div className="mt-4 flex flex-col gap-4">
            {p.canEdit ? (
              <section className="rounded-panel border border-line">
                <h3 className="flex items-center gap-2 border-b border-line px-4 py-3 text-h3 font-semibold"><KeyRound size={16} aria-hidden className="text-ink-3" />Password</h3>
                {!p.noAdminSetPassword ? (
                <ActionRow title="Set a password" text="Type or generate a new password for them. Signs them out everywhere else.">
                  {!pwOpen ? <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setPwOpen(true)}>Set a password</button> : null}
                </ActionRow>
                ) : null}
                {pwOpen && !p.noAdminSetPassword ? (
                  <form action={pwAction} className="flex flex-col gap-3 border-b border-line bg-sunken px-4 py-4">
                    <input type="hidden" name="cid" value={cids.password ?? ""} />
                    <input type="hidden" name="id" value={u.id} />
                    <PasswordFields error={pwState.field === "password" ? pwState.error : undefined} lockForce={p.noSkipForcedChange} />
                    <div className="flex justify-end gap-2">
                      <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setPwOpen(false)}>Cancel</button>
                      <button type="submit" className="qd-btn qd-btn--primary qd-btn--sm" disabled={pwPending}>Save password</button>
                    </div>
                  </form>
                ) : null}
                <ActionRow title="Require a new password" text="They choose a new password the next time they sign in.">
                  <form action={resetAction}>
                    <input type="hidden" name="cid" value={cids.reset ?? ""} />
                    <input type="hidden" name="id" value={u.id} />
                    <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm">Require</button>
                  </form>
                </ActionRow>
                {u.status === "invited" ? (
                  <ActionRow title="Invite link" text="A new link for them to set their own password. Works once, for 3 days; any older link stops working.">
                    <form action={inviteAction}>
                      <input type="hidden" name="id" value={u.id} />
                      <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={invitePending}>Make a link</button>
                    </form>
                  </ActionRow>
                ) : null}
                {inviteState.link ? <div className="px-4 pb-4"><InviteLinkPanel link={inviteState.link} name={u.full_name} /></div> : null}
              </section>
            ) : null}
            {p.canStatus ? (
              <section className="rounded-panel border border-line">
                <h3 className="flex items-center gap-2 border-b border-line px-4 py-3 text-h3 font-semibold">
                  <UserCog size={16} aria-hidden className="text-ink-3" />Account status
                  <span className={`ml-auto inline-flex h-6 items-center rounded-full px-2.5 text-caption font-semibold ${u.status === "active" ? "bg-ok-bg text-ok" : u.status === "suspended" ? "bg-warn-bg text-warn" : "bg-sunken text-ink-3"}`}>
                    {u.status === "active" ? "Active" : u.status === "suspended" ? "Suspended" : u.status === "deactivated" ? "Deactivated" : "Invited"}
                  </span>
                </h3>
                {(["active", "suspended", "deactivated"] as const).filter((st) => st !== u.status).map((st) => (
                  <ActionRow
                    key={st} danger={st === "deactivated"}
                    title={st === "active" ? "Reactivate" : st === "suspended" ? "Suspend" : "Deactivate"}
                    text={st === "active" ? "They can sign in again with their current password." : st === "suspended" ? "Blocks sign-in for now. Everything is kept and you can undo it any time." : "Removes their access for good. Their history stays in reports."}
                  >
                    <form action={statusAction}>
                      <input type="hidden" name="cid" value={cids[st] ?? ""} />
                      <input type="hidden" name="id" value={u.id} />
                      <input type="hidden" name="status" value={st} />
                      <button type="submit" className={`qd-btn qd-btn--sm ${st === "deactivated" ? "qd-btn--danger" : "qd-btn--secondary"}`}>
                        {st === "active" ? "Reactivate" : st === "suspended" ? "Suspend" : "Deactivate"}
                      </button>
                    </form>
                  </ActionRow>
                ))}
              </section>
            ) : null}
            {p.canResetTwoFactor ? (
              <section className="flex flex-col gap-3 rounded-panel border border-line p-4" data-testid="reset-two-factor">
                <div>
                  <p className="text-table font-semibold text-ink">Reset two-factor</p>
                  <p className="text-caption text-ink-3">For someone who lost their phone or codes. Removes their authenticator, backup codes and remembered computers and signs them out everywhere; they set it up again at their next sign-in.</p>
                </div>
                <ResetTwoFactor userId={u.id} />
              </section>
            ) : null}
            {p.isSuperAdmin && u.status === "active" && p.roles.find((r) => r.id === u.role_id)?.tier !== 1 ? (
              <SuperAdminHandover userId={u.id} name={u.full_name} roles={p.roles.filter((r) => r.tier === 2).map((r) => ({ id: r.id, name: r.name }))} />
            ) : null}
            <FormStatus state={inviteState.error ? inviteState : pwState.error || pwState.ok ? pwState : statusState.error || statusState.ok ? statusState : resetState} savedText={pwState.ok ? "Password saved." : undefined} />
          </div>
        ) : null}
      </SideSheet>
    </>
  );
}

function ActionRow({ title, text, danger = false, children }: { title: string; text: string; danger?: boolean; children: ReactNode }) {
  return (
    <div className={`flex items-center gap-4 border-b border-line px-4 py-3 last:border-0 ${danger ? "bg-bad-bg/40" : ""}`}>
      <div className="min-w-0 flex-1">
        <p className={`text-table font-semibold ${danger ? "text-bad" : "text-ink"}`}>{title}</p>
        <p className="text-caption text-ink-3">{text}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function DeskGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-caption font-semibold uppercase tracking-wide text-ink-3">{title}</p>
      <div className="flex flex-col divide-y divide-line rounded-control border border-line">{children}</div>
    </div>
  );
}

function ToggleRow({ label, name, value, checked, disabled, onChange, note, warn }: {
  label: string; name: string; value: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; note?: string; warn?: string;
}) {
  return (
    <label className={`flex items-center gap-3 px-3 py-2 ${disabled ? "" : "cursor-pointer hover:bg-sunken"}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-table text-ink">{label}</span>
        {note ? <span className="block text-caption text-ink-3">{note}</span> : null}
        {warn ? <span className="flex items-center gap-1 text-caption text-warn"><TriangleAlert size={12} aria-hidden />{warn}</span> : null}
      </span>
      <input type="checkbox" name={name} value={value} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
    </label>
  );
}
