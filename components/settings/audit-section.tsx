import Link from "next/link";
import type { ShellContext } from "@/lib/context/types";
import { rpc } from "@/lib/server/rpc";
import { Table, Td } from "@/components/ui/panel";
import { Primary, SettingsCard, SettingsPage } from "./layout";
import { createT } from "@/lib/labels/format";

interface AuditRow {
  id: number; created_at: string; actor_display_name: string | null; actor_kind: string; action: string;
  resource_type: string; resource_id: string | null; diff: Record<string, unknown>; ip_address: string | null;
}

export interface AuditFilters { from?: string; to?: string; action?: string; resource_type?: string; resource_id?: string; actor_user_id?: string }

/** Settings, Audit log (07 §3.8, ux-spec §10.15): filters, 100 rows a page, the diff per row. Each search is audited. */
export async function AuditSection({ ctx, filters, page }: { ctx: ShellContext; filters: AuditFilters; page: number }) {
  const t = createT(ctx.labels);
  const r = await rpc<{ rows: AuditRow[]; has_more: boolean }>("audit_search", { p_filters: filters, p_page: page });
  const rows = r.ok ? r.data.rows : [];
  const more = r.ok && r.data.has_more;
  const fmt = (iso: string) => new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: ctx.clock.timeZone }).format(new Date(iso));
  const qs = (p: number) => `?${new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), page: String(p) })}`;

  return (
    <SettingsPage title="Audit log"
      description={t("Every change any {user} made, who made it and when. Entries can never be edited or removed.")}
      scope={`${ctx.organisation.name} · append-only, hash-chained`}>
      <SettingsCard flush>
      <form className="grid grid-cols-2 items-end gap-3 border-b border-line px-4 py-3 tablet:grid-cols-3 desktop:grid-cols-[10.5rem_10.5rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]" role="search">
        <label className="qd-field"><span className="qd-label">From</span><input type="date" name="from" defaultValue={filters.from?.slice(0, 10)} className="qd-input" /></label>
        <label className="qd-field"><span className="qd-label">To</span><input type="date" name="to" defaultValue={filters.to?.slice(0, 10)} className="qd-input" /></label>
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
