import Link from "next/link";
import { Globe, House } from "lucide-react";
import { phoneCodeOf, type ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { landingOptions } from "@/lib/nav/landing";
import { hasLimit, PERMISSIONS } from "@/lib/permissions/catalogue";
import { PERMISSION_GROUPS, ROLE_ONLY_GROUP, SENSITIVE } from "@/lib/permissions/groups";
import { landingRecords, peopleAbove, listLocations, listRoles, listUsers, rolePermissions, roleTwoFactorSetup, seesAllLocations, userStatusCounts } from "@/lib/admin/data";
import { Badge, Table, Td } from "@/components/ui/panel";
import { Primary, RowActions, SettingsCard, SettingsPage } from "./layout";
import { PlanRoom } from "./plan-room";
import { UserSheet } from "./heavy-forms";
import type { SheetGroup, SheetRole } from "./user-sheet";
import { userExclusions, userHalls } from "@/lib/setup/data";
import { recordSettings } from "@/lib/setup/record-settings";
import { PeopleTabs } from "./people-tabs";
import { formatWhen } from "@/lib/time/clock";

const STATUS_TONE = { active: "ok", invited: "info", suspended: "warn", deactivated: "neutral" } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Settings, {User_plural} (ux-spec §10.15; renamed from Staff, D-0109): everyone who signs in,
 * their role, where they work, the page they start on, and their {counter_plural}.
 */
const STATUSES = ["active", "invited", "suspended", "deactivated"] as const;

export async function UsersSection({ ctx, page, q, role, status, at, twoFactor }: { ctx: ShellContext; page: number; q: string; role: string; status: string; at: string; twoFactor?: string }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const loc = ctx.currentLocation;
  const roleFilter = UUID.test(role) ? role : "";
  const statusFilter = (STATUSES as readonly string[]).includes(status) ? status : "";
  const atFilter = UUID.test(at) ? at : "";
  // "See who has not" set up two-factor, from the role's page (D-0287).
  const missing = roleFilter && twoFactor === "missing" ? (await roleTwoFactorSetup(roleFilter))?.missing ?? [] : undefined;
  const [{ rows, more, locations: userLocs }, roles, perms, locations, hallsByUser, records, allScope, counts] = await Promise.all([
    listUsers(page, q, { roleId: roleFilter || undefined, status: statusFilter || undefined, locationId: atFilter || undefined, ids: missing }), listRoles(), rolePermissions(), listLocations(),
    userHalls(), landingRecords(), seesAllLocations(ctx.user.id), userStatusCounts(),
  ]);
  const [exclByUser, ownSettings, aboveMe] = await Promise.all([userExclusions(rows.map((u) => u.id)), recordSettings("user", rows.map((u) => u.id)), ctx.user.isSuperAdmin ? new Set<string>() : peopleAbove(rows.map((u) => u.id))]);
  const name = (n: string) => formatText(n, ctx.labels);
  const locName = new Map(locations.map((l) => [l.id, l.name]));
  const locCode = new Map(locations.map((l) => [l.id, l.short_name ?? l.location_code]));
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const hallName = new Map(records.halls.map((h) => [h.id, h.name ?? t.word("hall")]));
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
    id: g.id, title: t(g.title), summary: t(g.summary), icon: g.icon, module: g.id !== ROLE_ONLY_GROUP, items: g.keys.map((k) => ({ key: k, label: t(desc.get(k) ?? k), sensitive: SENSITIVE.has(k) })),
  }));
  const sheetRoles: SheetRole[] = roles.map((r) => ({ id: r.id, name: name(r.name), tier: r.tier, scope: r.location_scope, permissions: perms.get(r.id) ?? [], twoFactor: r.tier === 1 ? "mandatory" : r.two_factor }));
  const sheetLocs = locations.map((l) => ({ id: l.id, code: l.location_code, name: l.name }));
  const counterNamesOf = (userId: string) => records.counters.filter((c) => c.assignees.includes(userId)).map((c) => allCounterNames.get(c.id) ?? "");
  const common = {
    roles: sheetRoles, groups, locations: sheetLocs, landing,
    desks: records.counters.filter((c) => c.type !== "display").map((c) => ({ id: c.id, name: c.name, type: c.type, location_id: c.location_id, assignees: c.assignees })),
    halls: records.halls.map((h) => ({ id: h.id, name: h.name ?? t.word("hall"), location_id: h.location_id })), labels: ctx.labels, countryCode: phoneCodeOf(ctx),
    canEdit: can("users.manage"), canStatus: can("users.delete"), canLanding: can("users.landing_page"),
    canAllScope: allScope, isSuperAdmin: ctx.user.isSuperAdmin,
    // v6.1 §5.2 behaviour limits on the person adding users (never on a Super Admin).
    noAdminSetPassword: hasLimit(ctx.permissions, ctx.user.isSuperAdmin, "users.no_admin_set_password"),
    noSkipForcedChange: hasLimit(ctx.permissions, ctx.user.isSuperAdmin, "users.no_skip_forced_change"),
  };
  const fmt = (iso: string | null) => (iso ? formatWhen(iso, ctx.clock) : "Never");
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const link = (o: { status?: string; page?: number }) => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (roleFilter) p.set("role", roleFilter);
    if (missing) p.set("two_factor", "missing");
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
          {can("users.manage") ? <UserSheet {...common} user={null} title={t("Add {user}")} triggerLabel={t("Add {user}")} triggerClass="qd-btn qd-btn--primary" /> : null}
        </>
      }
    >
      <PlanRoom ctx={ctx} kind="users" />
      {can("roles.view") || can("roles.manage") || ctx.user.isSuperAdmin
        ? <PeopleTabs active="users" usersLabel={t("{User_plural}")} showRoles={can("roles.view") || can("roles.manage")} showSessions={ctx.user.isSuperAdmin} /> : null}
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
          {missing ? <input type="hidden" name="two_factor" value="missing" /> : null}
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
          {q || roleFilter || atFilter ? <Link href={statusFilter ? `/settings/users?status=${statusFilter}` : "/settings/users"} className="qd-btn qd-btn--ghost">Clear</Link> : null}
        </form>
        {missing ? <p className="border-b border-line px-4 py-2 text-table text-ink-2" data-testid="two-factor-missing">Only those who have not set up two-factor sign-in.</p> : null}
        <Table head={[t("{User}"), "Role", "Starts on", t("Desks and {hall_plural}"), "Status", ""]} empty={rows.length ? undefined : "No one matches."}>
          {rows.map((u) => {
            const r = roleById.get(u.role_id);
            const everywhere = !!r && (r.tier === 1 || r.location_scope === "all");
            // Someone with a right the viewer lacks can be looked at, not changed (D-0284).
            const above = aboveMe.has(u.id);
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
                <Td className="text-ink-2">
                  {[...counterNamesOf(u.id), ...(hallsByUser.get(u.id) ?? []).map((h) => hallName.get(h)).filter(Boolean)].join(", ") || <span className="text-ink-3">—</span>}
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
                    canResetTwoFactor={can("users.reset_2fa") && !above && u.id !== ctx.user.id}
                    {...(above ? { canEdit: false, canStatus: false, canLanding: false, viewOnly: "They have rights you do not have, so only a Super Admin can change them." } : {})}
                    user={{ ...u, location_ids: userLocs.get(u.id) ?? [], exclusions: exclByUser.get(u.id) ?? {}, hall_ids: hallsByUser.get(u.id) ?? [],
                      out_of_order: ownSettings.get(u.id)?.["calls.provider_out_of_order"] === true }}
                    title={u.full_name}
                    triggerLabel={can("users.manage") && !above ? "Edit" : "View"}
                    triggerClass="qd-btn qd-btn--ghost qd-btn--sm"
                  />
                  {can("audit.view") ? <Link href={`/settings/audit?about_user=${u.id}`} className="qd-btn qd-btn--ghost qd-btn--sm" data-testid="user-activity">Activity</Link> : null}
                  {ctx.user.isSuperAdmin ? <Link href={`/settings/users?view=sessions&user=${u.id}`} className="qd-btn qd-btn--ghost qd-btn--sm" data-testid="user-sessions">Sessions</Link> : null}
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
