import Link from "next/link";
import type { ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { listLocations, listRoles, listUsers } from "@/lib/server/queries";
import { Badge, Table, Td } from "@/components/ui/panel";
import { Primary, RowActions, SettingsCard, SettingsPage } from "./layout";
import { StaffSheet } from "./staff-sheet";
import { setAssignmentsAction } from "@/app/actions/setup";
import { counterStaff, listCounters, listHalls, userHalls } from "@/lib/server/setup-queries";
import { CheckList } from "./fields";
import { RecordSheet } from "./record-sheet";

const STATUS_TONE = { active: "ok", invited: "info", suspended: "warn", deactivated: "neutral" } as const;

/** Settings, Staff (ux-spec §10.15): Name · Employee ID · Role · locations · Status · Last sign-in. */
export async function StaffSection({ ctx, page, q }: { ctx: ShellContext; page: number; q: string }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const loc = ctx.currentLocation;
  const [{ rows, more, locations: userLocs }, roles, locations, counters, halls, staffByCounter, hallsByUser] = await Promise.all([
    listUsers(page, q), listRoles(), listLocations(),
    loc ? listCounters(loc.id) : Promise.resolve([]), loc ? listHalls(loc.id) : Promise.resolve([]), counterStaff(), userHalls(),
  ]);
  const countersOf = (userId: string) => counters.filter((c) => (staffByCounter.get(c.id) ?? []).includes(userId));
  const counterOpts = counters.map((c) => ({ id: c.id, label: c.name }));
  const hallOpts = halls.map((h) => ({ id: h.id, label: h.name ?? t.word("hall") }));
  const roleName = new Map(roles.map((r) => [r.id, formatText(r.name, ctx.labels)]));
  const locCode = new Map(locations.map((l) => [l.id, l.location_code]));
  const sheetRoles = roles.map((r) => ({ id: r.id, name: formatText(r.name, ctx.labels), tier: r.tier }));
  const sheetLocs = locations.map((l) => ({ id: l.id, code: l.location_code, name: l.name }));
  const common = {
    roles: sheetRoles, locations: sheetLocs, locationWord: t("{Location_plural}"), countryCode: ctx.organisation.countryCode,
    canEdit: can("users.edit"), canStatus: can("users.deactivate"), canLanding: can("users.landing_page"), isSuperAdmin: ctx.user.isSuperAdmin,
  };
  const fmt = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: ctx.clock.timeZone }).format(new Date(iso)) : "Never");

  return (
    <SettingsPage
      title="Staff"
      description={t("Everyone who signs in: their role, the {location_plural} they work at and the {counter_plural} they may use.")}
      scope={`${ctx.currentLocation?.name ?? ctx.organisation.name} · every change is audited`}
      actions={can("users.create") ? <StaffSheet {...common} user={null} title={t("Add {user}")} triggerLabel={t("Add {user}")} triggerClass="qd-btn qd-btn--primary" /> : null}
    >
      <SettingsCard flush>
      <form className="flex flex-wrap gap-2 border-b border-line px-4 py-3" role="search">
        <input name="q" defaultValue={q} placeholder="Search by name or username" className="qd-input min-w-0 flex-1 tablet:max-w-80" aria-label="Search" />
        <button className="qd-btn qd-btn--secondary" type="submit">Search</button>
      </form>
      <Table head={["Name", "Role", t("{Counter_plural}"), "Status", "Last sign-in", ""]} empty={rows.length ? undefined : "No one matches."}>
        {rows.map((u) => (
          <tr key={u.id}>
            <Td>
              <Primary sub={<>{u.username}{u.employee_id ? <> · <span className="figures">{u.employee_id}</span></> : null}</>}>{u.full_name}</Primary>
            </Td>
            <Td>
              <Primary sub={<>{t("{Location_plural}")}: <span className="figures">{(userLocs.get(u.id) ?? []).map((id) => locCode.get(id)).filter(Boolean).join(", ") || (roles.find((r) => r.id === u.role_id)?.tier === 1 ? "All" : "—")}</span></>}>
                <span className="font-normal">{roleName.get(u.role_id) ?? "—"}</span>
              </Primary>
            </Td>
            <Td>
              {loc && (userLocs.get(u.id) ?? []).includes(loc.id) && can("users.edit") ? (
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
            <Td nowrap><Badge tone={STATUS_TONE[u.status as keyof typeof STATUS_TONE] ?? "neutral"}>{u.status[0]!.toUpperCase() + u.status.slice(1)}</Badge></Td>
            <Td nowrap className="text-ink-2">{fmt(u.last_sign_in_at)}</Td>
            <Td><RowActions>
              <StaffSheet {...common} user={{ ...u, location_ids: userLocs.get(u.id) ?? [] }} title={u.full_name} triggerLabel={can("users.edit") ? "Edit" : "View"} triggerClass="qd-btn qd-btn--ghost qd-btn--sm" />
            </RowActions></Td>
          </tr>
        ))}
      </Table>
      {page > 1 || more ? (
        <div className="flex justify-end gap-2 px-4 py-3">
          {page > 1 ? <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={`?page=${page - 1}&q=${encodeURIComponent(q)}`}>Previous</Link> : null}
          {more ? <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={`?page=${page + 1}&q=${encodeURIComponent(q)}`}>Next</Link> : null}
        </div>
      ) : null}
      </SettingsCard>
    </SettingsPage>
  );
}
