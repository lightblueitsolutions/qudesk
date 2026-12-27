import Link from "next/link";
import type { ShellContext } from "@/lib/context/types";
import { rpc } from "@/lib/server/rpc";
import { Table, Td } from "@/components/ui/panel";
import { Primary, SettingsCard, SettingsPage } from "./layout";
import { createT } from "@/lib/labels/format";
import { allRows } from "@/lib/supabase/all-rows";
import { supabaseServer } from "@/lib/supabase/server";
import { formatWhen } from "@/lib/time/clock";
import { DateBox } from "@/components/ui/date-box";
import type { AuditFilters } from "@/lib/admin/audit-filters";
import { dayBounds } from "@/lib/time/days";

interface AuditRow {
  id: number; created_at: string; actor_display_name: string | null; actor_kind: string; action: string;
  resource_type: string; resource_id: string | null; diff: Record<string, unknown>; ip_address: string | null;
}

/**
 * Settings, Audit trail (07 §3.8, ux-spec §10.15, LBIT v4.1 §10.3): filters by date, {user},
 * {location}, record and action; 100 rows a page; the diff per row. Each search is audited.
 * `about_user` is one {user}'s activity: what they did and what was done to their account.
 */
export async function AuditSection({ ctx, filters, page, tabs, canExport }: { ctx: ShellContext; filters: AuditFilters; page: number; canExport: boolean; tabs?: React.ReactNode }) {
  const t = createT(ctx.labels);
  const db = await supabaseServer();
  const bounds = dayBounds(filters.from, filters.to, ctx.clock.timeZone);
  const [r, people] = await Promise.all([
    rpc<{ rows: AuditRow[]; has_more: boolean }>("audit_search", { p_filters: { ...filters, from: bounds.from, to: bounds.until }, p_page: page }),
    allRows<{ id: string; full_name: string }>((a, b) => db.from("users").select("id, full_name").order("full_name").order("id").range(a, b)),
  ]);
  const users = people;
  const about = filters.about_user ? users.find((x) => x.id === filters.about_user) : undefined;
  const who = filters.about_user ?? filters.actor_user_id ?? "";
  const rows = r.ok ? r.data.rows : [];
  const more = r.ok && r.data.has_more;
  const fmt = (iso: string) => formatWhen(iso, ctx.clock, true);
  const chosen = Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) as Record<string, string>;
  const qs = (p: number) => `?${new URLSearchParams({ ...chosen, page: String(p) })}`;

  return (
    <SettingsPage title={about ? `Activity: ${about.full_name}` : "Audit Trail"}
      description={t("Every change any {user} made, who made it and when. Entries can never be edited or removed.")}
      scope="Append-only, hash-chained"
      actions={canExport && rows.length ? <a href={`/api/audit/export?${new URLSearchParams(chosen)}`} download className="qd-btn qd-btn--secondary">Download as a file</a> : null}>
      {tabs}
      <SettingsCard flush>
      <form className="grid grid-cols-2 items-end gap-3 border-b border-line px-4 py-3 tablet:grid-cols-3 desktop:grid-cols-4" role="search">
        <label className="qd-field"><span className="qd-label">From</span><DateBox aria-label="From" name="from" defaultValue={filters.from} className="w-full" /></label>
        <label className="qd-field"><span className="qd-label">To</span><DateBox aria-label="To" name="to" defaultValue={filters.to} className="w-full" /></label>
        <label className="qd-field"><span className="qd-label">{t("{User}")}</span>
          <select name="about_user" defaultValue={who} className="qd-input">
            <option value="">Anyone</option>
            {users.map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}
          </select>
        </label>
        {ctx.locations.length > 1 ? (
          <label className="qd-field"><span className="qd-label">{t("{Location}")}</span>
            <select name="location_id" defaultValue={filters.location_id ?? ""} className="qd-input">
              <option value="">{t("All {location_plural}")}</option>
              {ctx.locations.map((l) => <option key={l.id} value={l.id}>{l.code} {l.name}</option>)}
            </select>
          </label>
        ) : null}
        <label className="qd-field"><span className="qd-label">Action</span><input name="action" defaultValue={filters.action} placeholder="users.created" className="qd-input" /></label>
        <label className="qd-field"><span className="qd-label">Resource</span><input name="resource_type" defaultValue={filters.resource_type} placeholder="user" className="qd-input" /></label>
        <label className="qd-field"><span className="qd-label">Record id</span><input name="resource_id" defaultValue={filters.resource_id} className="qd-input font-mono" /></label>
        <button type="submit" className="qd-btn qd-btn--secondary">Filter</button>
      </form>
      {!r.ok ? <p className="p-4 text-table text-bad">The audit log could not be read.</p> : null}
      <Table head={["Time", "Who and what", "Record", "IP", ""]} empty={r.ok && !rows.length ? "Nothing matches these filters." : undefined}>
        {rows.map((a) => (
          <tr key={a.id} className="align-top">
            <Td mono>{fmt(a.created_at)}</Td>
            <Td>
              <Primary sub={<><span className="font-mono">{a.action}</span> · {a.resource_type}</>}>
                {a.actor_display_name ?? (a.actor_kind === "system" ? "System" : a.actor_kind === "product_admin" ? "Platform support" : "—")}
                {typeof a.diff?.via_ai === "string" ? (
                  <span className="ml-2 rounded-control bg-brand-subtle px-2 py-0.5 text-caption text-brand" data-testid="via-ai">via AI assistant ({a.diff.via_ai})</span>
                ) : null}
              </Primary>
            </Td>
            <Td mono>{a.resource_id ? <Link href={`?resource_type=${a.resource_type}&resource_id=${encodeURIComponent(a.resource_id)}`} className="underline">{a.resource_id.slice(0, 8)}</Link> : "—"}</Td>
            <Td mono>{a.ip_address || "—"}</Td>
            <Td>
              <details>
                <summary className="cursor-pointer text-small text-brand">Changes</summary>
                <pre className="mt-2 max-w-120 overflow-x-auto whitespace-pre-wrap rounded-control bg-sunken p-2 font-mono text-caption">{JSON.stringify(a.diff, null, 2)}</pre>
              </details>
            </Td>
          </tr>
        ))}
      </Table>
      {page > 1 || more ? (
        <div className="flex justify-end gap-2 px-4 py-3">
          {page > 1 ? <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={qs(page - 1)}>Previous</Link> : null}
          {more ? <Link className="qd-btn qd-btn--secondary qd-btn--sm" href={qs(page + 1)}>Next</Link> : null}
        </div>
      ) : null}
      </SettingsCard>
    </SettingsPage>
  );
}
