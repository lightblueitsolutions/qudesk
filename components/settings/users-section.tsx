import Link from "next/link";
import { Globe, House } from "lucide-react";
import type { ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { landingOptions } from "@/lib/nav/landing";
import { PERMISSIONS } from "@/lib/permissions/catalogue";
import { PERMISSION_GROUPS, SENSITIVE } from "@/lib/permissions/groups";
import { landingRecords, listLocations, listRoles, listUsers, rolePermissions, seesAllLocations, userStatusCounts } from "@/lib/server/queries";
import { Badge, Table, Td } from "@/components/ui/panel";
import { Primary, RowActions, SettingsCard, SettingsPage } from "./layout";
import { UserSheet, type SheetGroup, type SheetRole } from "./user-sheet";
import { setAssignmentsAction } from "@/app/actions/setup";
import { counterStaff, listCounters, listHalls, userHalls } from "@/lib/server/setup-queries";
import { CheckList } from "./fields";
import { RecordSheet } from "./record-sheet";
import { PeopleTabs } from "./people-tabs";

const STATUS_TONE = { active: "ok", invited: "info", suspended: "warn", deactivated: "neutral" } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Settings, {User_plural} (ux-spec §10.15; renamed from Staff, D-0109): everyone who signs in,
 * their role, where they work, the page they start on, and their {counter_plural}.
 */
const STATUSES = ["active", "invited", "suspended", "deactivated"] as const;

export async function UsersSection({ ctx, page, q, role, status, at }: { ctx: ShellContext; page: number; q: string; role: string; status: string; at: string }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const loc = ctx.currentLocation;
  const roleFilter = UUID.test(role) ? role : "";
  const statusFilter = (STATUSES as readonly string[]).includes(status) ? status : "";
  const atFilter = UUID.test(at) ? at : "";
  const [{ rows, more, locations: userLocs }, roles, perms, locations, counters, halls, staffByCounter, hallsByUser, records, allScope, counts] = await Promise.all([
    listUsers(page, q, { roleId: roleFilter || undefined, status: statusFilter || undefined, locationId: atFilter || undefined }), listRoles(), rolePermissions(), listLocations(),
    loc ? listCounters(loc.id) : Promise.resolve([]), loc ? listHalls(loc.id) : Promise.resolve([]), counterStaff(), userHalls(),
    landingRecords(), seesAllLocations(ctx.user.id), userStatusCounts(),
  ]);
  const name = (n: string) => formatText(n, ctx.labels);
  const locName = new Map(locations.map((l) => [l.id, l.name]));
  const locCode = new Map(locations.map((l) => [l.id, l.short_name ?? l.location_code]));
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const countersOf = (userId: string) => counters.filter((c) => (staffByCounter.get(c.id) ?? []).includes(userId));
  const counterOpts = counters.map((c) => ({ id: c.id, label: c.name }));
  const hallOpts = halls.map((h) => ({ id: h.id, label: h.name ?? t.word("hall") }));
  const allCounterNames = new Map(records.counters.map((c) => [c.id, c.name]));

  const landing = landingOptions(t, {
    counters: records.counters.map((c) => ({ ...c, locationName: locName.get(c.location_id) ?? "" })),
    halls: records.halls.map((h) => ({ id: h.id, name: h.name ?? t.word("hall"), location_id: h.location_id, locationName: locName.get(h.location_id) ?? "" })),
  });
  const landingLabel = (path: string | null) => {
    if (!path) return null;
    const o = landing.find((x) => x.path === path);
    return o ? o.label : path;
  };
  const desc = new Map(PERMISSIONS.map((p) => [p.key, p.description]));
  const groups: SheetGroup[] = PERMISSION_GROUPS.map((g) => ({
    id: g.id, title: t(g.title), items: g.keys.map((k) => ({ key: k, label: t(desc.get(k) ?? k), sensitive: SENSITIVE.has(k) })),
  }));
  const sheetRoles: SheetRole[] = roles.map((r) => ({ id: r.id, name: name(r.name), tier: r.tier, scope: r.location_scope, permissions: perms.get(r.id) ?? [] }));
  const sheetLocs = locations.map((l) => ({ id: l.id, code: l.location_code, name: l.name }));
  const counterNamesOf = (userId: string) => records.counters.filter((c) => c.assignees.includes(userId)).map((c) => allCounterNames.get(c.id) ?? "");
  const common = {
    roles: sheetRoles, groups, locations: sheetLocs, landing, labels: ctx.labels, countryCode: ctx.organisation.countryCode,
    canEdit: can("users.edit"), canStatus: can("users.deactivate"), canLanding: can("users.landing_page"),
    canAllScope: allScope, isSuperAdmin: ctx.user.isSuperAdmin,
  };
  const fmt = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: ctx.clock.timeZone }).format(new Date(iso)) : "Never");
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const link = (o: { status?: string; page?: number }) => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (roleFilter) p.set("role", roleFilter);
    if (atFilter) p.set("at", atFilter);
    const st = o.status ?? statusFilter;
    if (st) p.set("status", st);
    if (o.page && o.page > 1) p.set("page", String(o.page));
    const s = p.toString();
    return `/settings/users${s ? `?${s}` : ""}`;
  };
  const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

  return (
    <SettingsPage
      title={t("{User_plural}")}
      description={t("Everyone who signs in: their role, the {location_plural} they work at, the page they start on and the {counter_plural} they may use.")}
      scope={loc ? `${loc.name} · every change is audited` : "Every change is audited"}
      actions={
        <>
          {can("users.create") ? <UserSheet {...common} user={null} counterNames={[]} title={t("Add {user}")} triggerLabel={t("Add {user}")} triggerClass="qd-btn qd-btn--primary" /> : null}
        </>
      }
    >
      {can("roles.view") || can("roles.manage") ? <PeopleTabs active="users" usersLabel={t("{User_plural}")} /> : null}
      <SettingsCard flush>
        <nav aria-label="Status" className="flex gap-1 overflow-x-auto border-b border-line px-3 pt-2">
          {([["", "All", total], ...STATUSES.map((x) => [x, x[0]!.toUpperCase() + x.slice(1), counts[x] ?? 0])] as [string, string, number][]).map(([key, label, n]) => (
            <Link key={key || "all"} href={link({ status: key })} aria-current={statusFilter === key ? "page" : undefined}
              className={`-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-table ${statusFilter === key ? "border-brand font-semibold text-brand-text" : "border-transparent text-ink-2 hover:text-ink"}`}>
              {label}<span className="figures rounded-full bg-sunken px-1.5 text-caption text-ink-3">{n}</span>
            </Link>
          ))}
        </nav>
        <form className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3" role="search">
          {statusFilter ? <input type="hidden" name="status" value={statusFilter} /> : null}
          <div className="min-w-48 flex-1 tablet:max-w-72"><input name="q" defaultValue={q} placeholder="Search by name or username" className="qd-input" aria-label="Search" /></div>
          <div className="w-48 shrink-0">
            <select name="role" defaultValue={roleFilter} className="qd-select" aria-label="Role">
              <option value="">Every role</option>
              {roles.map((r) => <option key={r.id} value={r.id}>{name(r.name)}</option>)}
            </select>
          </div>
          {locations.length > 1 ? (
            <div className="w-48 shrink-0">
              <select name="at" defaultValue={atFilter} className="qd-select" aria-label={t.word("location")}>
                <option value="">{t("Every {location}")}</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.short_name ?? l.name}</option>)}
              </select>
            </div>
          ) : null}
          <button className="qd-btn qd-btn--secondary" type="submit">Search</button>
          {q || roleFilter || atFilter ? <Link href={link({ status: statusFilter })} className="qd-btn qd-btn--ghost">Clear</Link> : null}
        </form>
        <Table head={[t("{User}"), "Role", "Starts on", t("{Counter_plural}"), "Status", ""]} empty={rows.length ? undefined : "No one matches."}>
          {rows.map((u) => {
            const r = roleById.get(u.role_id);
            const everywhere = !!r && (r.tier === 1 || r.location_scope === "all");
            return (
              <tr key={u.id}>
                <Td nowrap>
                  <span className="flex items-center gap-3">
                    <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-subtle text-caption font-semibold text-brand-text">{initials(u.full_name)}</span>
                    <Primary sub={<>{u.username}{u.employee_id ? <> · <span className="figures">{u.employee_id}</span></> : null}</>}>{u.full_name}</Primary>
                  </span>
                </Td>
                <Td className="min-w-48">
                  <Primary sub={everywhere
                    ? <span className="inline-flex items-center gap-1"><Globe size={11} aria-hidden />{t("Every {location}")}</span>
                    : <>{t("{Location_plural}")}: <span className="figures">{(userLocs.get(u.id) ?? []).map((id) => locCode.get(id)).filter(Boolean).join(", ") || "—"}</span></>}>
                    <Link href={`/settings/roles?role=${u.role_id}`} className="font-normal hover:underline">{r ? name(r.name) : "—"}</Link>
                  </Primary>
                </Td>
                <Td nowrap className="text-ink-2">
                  {u.landing_page ? <span className="inline-flex items-center gap-1.5"><House size={13} aria-hidden className="text-ink-3" />{landingLabel(u.landing_page)}</span> : <span className="text-ink-3">Automatic</span>}
                </Td>
                <Td>
                  {loc && (everywhere || (userLocs.get(u.id) ?? []).includes(loc.id)) && can("users.edit") ? (
                    <RecordSheet
                      title={t("{Counter_plural} and {hall_plural} · {name}", { name: u.full_name })}
                      triggerLabel={countersOf(u.id).map((c) => c.name).join(", ") || "Assign"}
                      triggerClass="qd-btn qd-btn--ghost qd-btn--sm"
                      locationId={loc.id}
                      save={setAssignmentsAction}
                    >
                      <input type="hidden" name="user_id" value={u.id} />
                      <fieldset className="flex flex-col gap-2">
                        <legend className="qd-label mb-1">{t("{Counter_plural} at {location_name}", { location_name: loc.name })}</legend>
                        <CheckList name="counter_ids" options={counterOpts} checked={countersOf(u.id).map((c) => c.id)} empty={t("No {counter_plural} yet.")} />
                        <span className="qd-help">{t("With more than one, they pick today's {counter} after signing in.")}</span>
                      </fieldset>
                      <fieldset className="flex flex-col gap-2">
                        <legend className="qd-label mb-1">{t("{Hall_plural} they run as a {queue_operator}")}</legend>
                        <CheckList name="hall_ids" options={hallOpts} checked={(hallsByUser.get(u.id) ?? []).filter((h) => halls.some((x) => x.id === h))} />
                        <span className="qd-help">{t("None ticked means every {hall} at this {location}.")}</span>
                      </fieldset>
                    </RecordSheet>
                  ) : <span className="text-ink-3">{countersOf(u.id).map((c) => c.name).join(", ") || "—"}</span>}
                </Td>
                <Td nowrap>
                  <span className="flex flex-col items-start gap-0.5">
                    <Badge tone={STATUS_TONE[u.status as keyof typeof STATUS_TONE] ?? "neutral"}>{u.status[0]!.toUpperCase() + u.status.slice(1)}</Badge>
                    <span className="text-caption text-ink-3">Last in: {fmt(u.last_sign_in_at)}</span>
                  </span>
                </Td>
                <Td><RowActions>
                  <UserSheet
                    {...common}
                    user={{ ...u, location_ids: userLocs.get(u.id) ?? [] }}
                    counterNames={counterNamesOf(u.id)}
                    title={u.full_name}
                    triggerLabel={can("users.edit") ? "Edit" : "View"}
                    triggerClass="qd-btn qd-btn--ghost qd-btn--sm"
                  />
                </RowActions></Td>
              </tr>
            );
          })}
        </Table>
        {page > 1 || more ? (
          <div className="flex justify-end gap-2 px-4 py-3">
            {page > 1 ? <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={link({ page: page - 1 })}>Previous</Link> : null}
            {more ? <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={link({ page: page + 1 })}>Next</Link> : null}
          </div>
        ) : null}
      </SettingsCard>
    </SettingsPage>
  );
}
