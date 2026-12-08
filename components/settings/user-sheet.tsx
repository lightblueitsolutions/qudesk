"use client";

import { startTransition, useActionState, useMemo, useState } from "react";
import { Globe, House, KeyRound, MapPin, ShieldCheck, TriangleAlert } from "lucide-react";
import { forceResetAction, saveUserAction, setUserPasswordAction, setUserStatusAction, type ActionState } from "@/app/actions/admin";
import { PasswordFields } from "@/components/settings/password-fields";
import { UsernameField } from "@/components/settings/username-field";
import { Field, TextInput } from "@/components/ui/field";
import { FormStatus } from "@/components/ui/form-status";
import { PhoneInput } from "@/components/ui/phone-input";
import { SideSheet } from "@/components/ui/side-sheet";
import { createT, type Labels } from "@/lib/labels/format";
import { optionsFor, type LandingOption } from "@/lib/nav/landing";
import type { LocationScope } from "@/lib/permissions/groups";

export interface UserSheetUser {
  id: string; username: string; full_name: string; email: string; phone: string | null; employee_id: string | null;
  role_id: string; status: string; landing_page: string | null; location_ids: string[];
}
export interface SheetRole { id: string; name: string; tier: number; scope: LocationScope; permissions: string[] }
export interface SheetGroup { id: string; title: string; items: { key: string; label: string; sensitive: boolean }[] }

interface Props {
  user: UserSheetUser | null;
  roles: SheetRole[];
  groups: SheetGroup[];
  locations: { id: string; code: string; name: string }[];
  landing: LandingOption[];
  counterNames: string[];
  labels: Labels;
  countryCode: string;
  canEdit: boolean;
  canStatus: boolean;
  canLanding: boolean;
  canAllScope: boolean;
  isSuperAdmin: boolean;
  triggerLabel: string;
  triggerClass: string;
  title: string;
}

const newCid = () => crypto.randomUUID();
const GROUP_ORDER: LandingOption["group"][] = ["Main", "Workspaces", "Reports", "Settings", "Personal"];

/**
 * Add or edit one user in the side sheet (D-0109, D-0110). Details holds who they are, their
 * role and {location_plural}; Access shows their start page and, live as the role or
 * {location_plural} change, exactly what they will be able to see and do.
 */
export function UserSheet(p: Props) {
  const t = createT(p.labels);
  const u = p.user;
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"details" | "access">("details");
  const [roleId, setRoleId] = useState(u?.role_id ?? "");
  const [locIds, setLocIds] = useState<string[]>(u ? u.location_ids : p.locations.length === 1 ? [p.locations[0]!.id] : []);
  const [landing, setLanding] = useState(u?.landing_page ?? "");
  const [cids, setCids] = useState<Record<string, string>>({});
  const [state, action, pending] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await saveUserAction(prev, f);
    if (r.ok && !u) setOpen(false);
    if (r.ok) setCids((c) => ({ ...c, save: newCid(), rename: newCid() }));
    return r;
  }, {} as ActionState);
  const [statusState, statusAction] = useActionState(setUserStatusAction, {} as ActionState);
  const [resetState, resetAction] = useActionState(forceResetAction, {} as ActionState);
  const [pwOpen, setPwOpen] = useState(false);
  const [pwState, pwAction, pwPending] = useActionState(async (prev: ActionState, f: FormData) => {
    const r = await setUserPasswordAction(prev, f);
    if (r.ok) { setPwOpen(false); setCids((c) => ({ ...c, password: newCid() })); }
    return r;
  }, {} as ActionState);

  const role = p.roles.find((r) => r.id === roleId) ?? null;
  const everywhere = !!role && (role.tier === 1 || role.scope === "all");
  const effectiveLocs = everywhere ? p.locations.map((l) => l.id) : locIds;
  const held = useMemo(() => new Set(role ? (role.tier === 1 ? p.groups.flatMap((g) => g.items.map((i) => i.key)) : role.permissions) : []), [role, p.groups]);
  const choices = useMemo(
    () => (role ? optionsFor(p.landing, { userId: u?.id ?? null, permissions: [...held], isSuperAdmin: role.tier === 1, locationIds: effectiveLocs }) : []),
    [role, p.landing, u?.id, held, effectiveLocs],
  );
  const landingOk = !landing || choices.some((c) => c.path === landing);
  const landingLabel = (path: string) => {
    const o = p.landing.find((x) => x.path === path);
    return o ? `${o.label}${o.detail ? ` · ${o.detail}` : ""}` : path;
  };
  const auto = !role ? "" : role.tier === 1 || effectiveLocs.length > 1 ? t("All {location_plural}")
    : p.counterNames.length === 1 ? p.counterNames[0]! : p.counterNames.length > 1 ? t("Pick a {counter} each day")
    : held.has("reports.view") ? "Today" : "My profile";
  const roleOptions = p.roles.filter((r) => r.tier === 2 || p.isSuperAdmin);

  return (
    <>
      <button
        type="button" className={p.triggerClass}
        onClick={() => {
          setCids({ save: newCid(), active: newCid(), suspended: newCid(), deactivated: newCid(), reset: newCid(), password: newCid(), rename: newCid() });
          setPwOpen(false);
          setRoleId(u?.role_id ?? ""); setLocIds(u ? u.location_ids : p.locations.length === 1 ? [p.locations[0]!.id] : []);
          setLanding(u?.landing_page ?? ""); setTab("details"); setOpen(true);
        }}
      >{p.triggerLabel}</button>
      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={p.title}
        footer={
          <>
            <span className="mr-auto self-center"><FormStatus state={state} /></span>
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOpen(false)}>Cancel</button>
            {p.canEdit || !u ? <button type="submit" form={`user-${u?.id ?? "new"}`} className="qd-btn qd-btn--primary" disabled={pending}>{u ? "Save" : t("Add {user}")}</button> : null}
          </>
        }
      >
        <div className="qd-seg mb-4 w-full" role="tablist" aria-label="Sections">
          <button type="button" role="tab" aria-selected={tab === "details"} className={`flex-1 ${tab === "details" ? "is-active" : ""}`} onClick={() => setTab("details")}>Details</button>
          <button type="button" role="tab" aria-selected={tab === "access"} className={`flex-1 ${tab === "access" ? "is-active" : ""}`} onClick={() => setTab("access")}>Access and start page</button>
        </div>

        <form
          id={`user-${u?.id ?? "new"}`}
          // Submitted by hand, not with action={...}: React resets a form after its action,
          // and a reset puts the role select on its first option (Super admin) and unticks
          // the {location_plural} on screen while the state keeps the old values, so the next
          // Save could send a role nobody chose (D-0136).
          onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => action(fd)); }}
          onInvalidCapture={() => setTab("details")} className="flex flex-col gap-4">
          <input type="hidden" name="cid" value={cids.save ?? ""} />
          {u ? <input type="hidden" name="id" value={u.id} /> : null}

          <div hidden={tab !== "details"} className="flex flex-col gap-4">
            <Field label="Full name"><TextInput name="full_name" defaultValue={u?.full_name} required maxLength={120} /></Field>
            <UsernameField key={`${u?.id ?? "new"}-${u?.username ?? ""}`} was={u?.username} disabled={!!u && !p.canEdit} error={state.field === "username" ? state.error : undefined} />
            {u ? <input type="hidden" name="cid_rename" value={cids.rename ?? ""} /> : null}
            <Field label="Sign-in email" help={u && !p.isSuperAdmin ? "Only the super admin can change the email." : undefined}>
              <TextInput name="email" type="email" defaultValue={u?.email} required disabled={!!u && !p.isSuperAdmin} />
            </Field>
            {u && !p.isSuperAdmin ? <input type="hidden" name="email" value={u.email} /> : null}
            <Field label="Phone (optional)"><PhoneInput defaultValue={u?.phone} defaultCode={p.countryCode} /></Field>
            <Field label="Employee ID (optional)"><TextInput name="employee_id" defaultValue={u?.employee_id ?? ""} maxLength={30} className="figures" /></Field>
            <Field label="Role" help={role ? `${held.size} permissions · ${everywhere ? t("every {location}") : t("their own {location_plural}")}` : undefined}>
              <select name="role_id" value={roleId} onChange={(e) => setRoleId(e.target.value)} className="qd-select" required>
                <option value="" disabled>Choose a role</option>
                {roleOptions.map((r) => (
                  <option key={r.id} value={r.id} disabled={r.scope === "all" && !p.canAllScope && r.id !== u?.role_id}>
                    {r.name}{r.tier === 2 && r.scope === "all" ? ` (${t("every {location}")})` : ""}
                  </option>
                ))}
              </select>
            </Field>
            <fieldset className="flex flex-col gap-2">
              <legend className="qd-label mb-1">{t("{Location_plural}")}</legend>
              {everywhere ? <p className="flex items-center gap-2 text-caption text-ink-3"><Globe size={14} aria-hidden />{t("This role works at every {location}; the ticks below are kept for later.")}</p> : null}
              {p.locations.map((l) => (
                <label key={l.id} className="flex items-center gap-2 text-table">
                  <input
                    type="checkbox" name="location_ids" value={l.id} className="qd-check"
                    checked={locIds.includes(l.id)}
                    onChange={(e) => setLocIds((s) => (e.target.checked ? [...s, l.id] : s.filter((x) => x !== l.id)))}
                  />
                  <span className="figures text-ink-3">{l.code}</span> {l.name}
                </label>
              ))}
            </fieldset>
            {!u ? (
              <fieldset className="flex flex-col gap-2 border-t border-line pt-4">
                <legend className="sr-only">Sign-in password</legend>
                <h3 className="flex items-center gap-2 text-h3 font-semibold"><KeyRound size={16} aria-hidden className="text-ink-3" />Sign-in password</h3>
                <PasswordFields optional error={state.field === "password" ? state.error : undefined} />
              </fieldset>
            ) : null}
          </div>

          <div hidden={tab !== "access"} className="flex flex-col gap-4">
            <section className="rounded-panel border border-line">
              <div className="flex items-center gap-2 border-b border-line px-4 py-3">
                <House size={16} aria-hidden className="text-ink-3" />
                <h3 className="text-h3 font-semibold text-ink">Start page</h3>
              </div>
              <div className="flex flex-col gap-2 p-4">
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
                    <p className="qd-help">
                      {role ? `Opens after signing in. Only pages this role can open are listed (${choices.length}).` : "Choose a role first."}
                    </p>
                    {!landingOk ? (
                      <p className="flex items-start gap-2 text-caption text-warn">
                        <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
                        {`"${landingLabel(landing)}" is not open to this role, so it goes back to automatic when you save.`}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-table text-ink-2">{landing ? landingLabel(landing) : `Automatic${auto ? ` (${auto})` : ""}`}</p>
                )}
              </div>
            </section>

            <section className="rounded-panel border border-line">
              <div className="flex items-center gap-2 border-b border-line px-4 py-3">
                <ShieldCheck size={16} aria-hidden className="text-ink-3" />
                <h3 className="min-w-0 flex-1 text-h3 font-semibold text-ink">What they can do</h3>
                {role ? <span className="figures text-caption text-ink-3">{held.size} permissions</span> : null}
              </div>
              {role ? (
                <div className="flex flex-col gap-3 p-4">
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-small">
                    <dt className="text-ink-3">Role</dt><dd className="font-semibold text-ink">{role.name}</dd>
                    <dt className="text-ink-3">{t("{Location_plural}")}</dt>
                    <dd className="flex items-center gap-1.5 text-ink-2">
                      {everywhere ? <Globe size={13} aria-hidden /> : <MapPin size={13} aria-hidden />}
                      {everywhere ? t("Every {location}, including new ones") : locIds.length ? p.locations.filter((l) => locIds.includes(l.id)).map((l) => `${l.code} ${l.name}`).join(", ") : t("None yet: tick at least one {location}")}
                    </dd>
                    <dt className="text-ink-3">{t("{Counter_plural}")}</dt>
                    <dd className="text-ink-2">{p.counterNames.length ? p.counterNames.join(", ") : u ? t("None assigned; set them from the {counter_plural} column") : t("Assign after adding")}</dd>
                  </dl>
                  <ul className="flex flex-col divide-y divide-line rounded-control border border-line">
                    {p.groups.map((g) => {
                      const mine = g.items.filter((i) => held.has(i.key));
                      return (
                        <li key={g.id} className="px-3 py-2">
                          <div className="flex items-center gap-2 text-small">
                            <span className={`min-w-0 flex-1 ${mine.length ? "font-semibold text-ink" : "text-ink-4"}`}>{g.title}</span>
                            <span className="figures text-caption text-ink-3">{mine.length}/{g.items.length}</span>
                          </div>
                          {mine.length ? (
                            <ul className="mt-1 flex flex-wrap gap-1">
                              {mine.map((i) => (
                                <li key={i.key} className={`inline-flex min-h-5 items-center rounded-full px-2 text-caption ${i.sensitive ? "bg-warn-bg text-warn" : "bg-sunken text-ink-2"}`}>{i.label}</li>
                              ))}
                            </ul>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  <p className="text-caption text-ink-3">Shaded amber: sensitive permissions that show in the data discipline report or reveal personal data.</p>
                </div>
              ) : <p className="p-4 text-table text-ink-3">Choose a role on the Details tab to see their access.</p>}
            </section>
          </div>
        </form>

        {u && p.canStatus ? (
          <div className="mt-6 flex flex-col gap-2 border-t border-line pt-4">
            <h3 className="flex items-center gap-2 text-h3 font-semibold"><KeyRound size={16} aria-hidden className="text-ink-3" />Sign-in</h3>
            <div className="flex flex-wrap gap-2">
              {(["active", "suspended", "deactivated"] as const).filter((s) => s !== u.status).map((s) => (
                <form key={s} action={statusAction}>
                  <input type="hidden" name="cid" value={cids[s] ?? ""} />
                  <input type="hidden" name="id" value={u.id} />
                  <input type="hidden" name="status" value={s} />
                  <button type="submit" className={`qd-btn qd-btn--sm ${s === "deactivated" ? "qd-btn--danger" : "qd-btn--secondary"}`}>
                    {s === "active" ? "Reactivate" : s === "suspended" ? "Suspend" : "Deactivate"}
                  </button>
                </form>
              ))}
              {p.canEdit ? (
                <form action={resetAction}>
                  <input type="hidden" name="cid" value={cids.reset ?? ""} />
                  <input type="hidden" name="id" value={u.id} />
                  <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm">Require a new password</button>
                </form>
              ) : null}
              {p.canEdit && !pwOpen ? (
                <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setPwOpen(true)}>Set a password</button>
              ) : null}
            </div>
            {p.canEdit && pwOpen ? (
              <form action={pwAction} className="flex flex-col gap-3 rounded-panel border border-line p-4">
                <input type="hidden" name="cid" value={cids.password ?? ""} />
                <input type="hidden" name="id" value={u.id} />
                <PasswordFields error={pwState.field === "password" ? pwState.error : undefined} />
                <p className="qd-help">Saving signs them out everywhere else.</p>
                <div className="flex gap-2">
                  <button type="submit" className="qd-btn qd-btn--primary qd-btn--sm" disabled={pwPending}>Save password</button>
                  <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setPwOpen(false)}>Cancel</button>
                </div>
              </form>
            ) : null}
            <FormStatus state={pwState.error || pwState.ok ? pwState : statusState.error || statusState.ok ? statusState : resetState} savedText={pwState.ok ? "Password saved." : undefined} />
          </div>
        ) : null}
      </SideSheet>
    </>
  );
}
