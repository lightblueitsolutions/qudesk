import Link from "next/link";
import type { ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { listLocations, listRoles, listUsers } from "@/lib/server/queries";
import { Badge, Panel, Table, Td } from "@/components/ui/panel";
import { StaffSheet } from "./staff-sheet";

const STATUS_TONE = { active: "ok", invited: "info", suspended: "warn", deactivated: "neutral" } as const;

/** Settings, Staff (ux-spec §10.15): Name · Employee ID · Role · locations · Status · Last sign-in. */
export async function StaffSection({ ctx, page, q }: { ctx: ShellContext; page: number; q: string }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const [{ rows, more, locations: userLocs }, roles, locations] = await Promise.all([listUsers(page, q), listRoles(), listLocations()]);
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
    <Panel
      title="Staff"
      meta={`${ctx.currentLocation?.name ?? ctx.organisation.name} · every change is audited`}
      actions={can("users.create") ? <StaffSheet {...common} user={null} title={t("Add {user}")} triggerLabel={t("Add {user}")} triggerClass="qd-btn qd-btn--primary qd-btn--sm" /> : null}
      bodyClassName=""
    >
      <form className="flex gap-2 border-b border-line p-3" role="search">
        <input name="q" defaultValue={q} placeholder="Search by name or username" className="qd-input max-w-80" aria-label="Search" />
        <button className="qd-btn qd-btn--secondary" type="submit">Search</button>
      </form>
      <Table head={["Name", "Employee ID", "Role", t("{Location_plural}"), "Status", "Last sign-in", ""]} empty={rows.length ? undefined : "No one matches."}>
        {rows.map((u) => (
          <tr key={u.id}>
            <Td><span className="font-semibold">{u.full_name}</span><span className="block text-caption text-ink-3">{u.username}</span></Td>
            <Td mono>{u.employee_id ?? "—"}</Td>
            <Td>{roleName.get(u.role_id) ?? "—"}</Td>
            <Td mono>{(userLocs.get(u.id) ?? []).map((id) => locCode.get(id)).filter(Boolean).join(", ") || (roles.find((r) => r.id === u.role_id)?.tier === 1 ? "All" : "—")}</Td>
            <Td><Badge tone={STATUS_TONE[u.status as keyof typeof STATUS_TONE] ?? "neutral"}>{u.status[0]!.toUpperCase() + u.status.slice(1)}</Badge></Td>
            <Td className="text-ink-2">{fmt(u.last_sign_in_at)}</Td>
            <Td className="text-right">
              <StaffSheet {...common} user={{ ...u, location_ids: userLocs.get(u.id) ?? [] }} title={u.full_name} triggerLabel={can("users.edit") ? "Edit" : "View"} triggerClass="qd-btn qd-btn--ghost qd-btn--sm" />
            </Td>
          </tr>
        ))}
      </Table>
      {page > 1 || more ? (
        <div className="flex justify-end gap-2 p-3">
          {page > 1 ? <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={`?page=${page - 1}&q=${encodeURIComponent(q)}`}>Previous</Link> : null}
          {more ? <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={`?page=${page + 1}&q=${encodeURIComponent(q)}`}>Next</Link> : null}
        </div>
      ) : null}
    </Panel>
  );
}
