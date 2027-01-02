import Link from "next/link";
import { firstOf } from "@/lib/format/shown";
import { activityText, type ActivityFilterValues, type AiActivityRow } from "@/lib/ai/view";
import { Badge, Table, Td } from "@/components/ui/panel";
import { formatWhen, type ClockSettings } from "@/lib/time/clock";
import { DateBox } from "@/components/ui/date-box";

/**
 * AI Activity (LBIT v6.1 §22.7): date and time, AI app, the action in plain words, the record
 * it touched with a link, and done or refused. `people` adds the person and role columns and
 * filters (the organisation-wide list); without it, it is the user's own list.
 */
export function AiActivityTable({ rows: all, failed, clock, filters, apps, people, roles, personLabel, exportHref }: {
  rows: AiActivityRow[]; failed: boolean; clock: ClockSettings; filters: ActivityFilterValues; apps: string[];
  people?: { id: string; name: string }[]; roles?: { id: string; name: string }[]; personLabel?: string; exportHref?: string;
}) {
  const { rows, more } = firstOf(all, 200);
  const head = [
    "Date and time", ...(people ? [personLabel ?? "", "Role"] : []), "AI app", "Action", "Record", "Result",
  ];
  return (
    <div className="flex flex-col">
      <form className="grid grid-cols-2 items-end gap-3 border-b border-line px-4 py-3 tablet:grid-cols-3 desktop:grid-cols-6" role="search" aria-label="Filter AI Activity">
        {people ? (
          <label className="qd-field"><span className="qd-label">{personLabel}</span>
            <select name="user" defaultValue={filters.user ?? ""} className="qd-select">
              <option value="">Anyone</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        ) : null}
        {roles ? (
          <label className="qd-field"><span className="qd-label">Role</span>
            <select name="role" defaultValue={filters.role ?? ""} className="qd-select">
              <option value="">Any role</option>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
        ) : null}
        <label className="qd-field"><span className="qd-label">AI app</span>
          <select name="ai_app" defaultValue={filters.ai_app ?? ""} className="qd-select">
            <option value="">Any AI app</option>
            {apps.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
        <label className="qd-field"><span className="qd-label">From</span><DateBox aria-label="From" name="from" defaultValue={filters.from} className="w-full" /></label>
        <label className="qd-field"><span className="qd-label">To</span><DateBox aria-label="To" name="to" defaultValue={filters.to} className="w-full" /></label>
        <label className="qd-field"><span className="qd-label">Viewed or changed</span>
          <select name="kind" defaultValue={filters.kind ?? ""} className="qd-select">
            <option value="">Both</option>
            <option value="viewed">Viewed</option>
            <option value="changed">Changed</option>
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="qd-btn qd-btn--secondary">Filter</button>
          {exportHref ? <a href={exportHref} className="qd-btn qd-btn--ghost">Export</a> : null}
        </div>
      </form>
      {failed ? <p className="p-4 text-table text-bad" role="alert">AI Activity could not be read. Load the page again.</p> : null}
      <Table head={head} empty={rows.length || failed ? undefined : "No AI Activity matches these filters."}>
        {rows.map((r) => (
          <tr key={r.id} className="align-top" data-testid="ai-activity-row">
            <Td mono nowrap>{formatWhen(r.at, clock)}</Td>
            {people ? <><Td>{r.user_name ?? "—"}</Td><Td>{r.role_name ?? "—"}</Td></> : null}
            <Td>{r.ai_app ?? "—"}</Td>
            <Td>{activityText(r)}</Td>
            <Td>{r.link ? <Link href={r.link} className="text-brand underline">Open</Link> : "—"}</Td>
            <Td>{r.result === "refused" ? <Badge tone="warn">Refused</Badge> : <Badge tone="ok">Done</Badge>}</Td>
          </tr>
        ))}
      </Table>
      {more ? <p className="border-t border-line px-4 py-3 text-caption text-ink-3" role="status">Showing the newest 200. Choose dates or an AI app to see others.</p> : null}
    </div>
  );
}
