import type { ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { rpc } from "@/lib/server/rpc";
import { Panel } from "@/components/ui/panel";
import { OpenRequestForm, RequestActions } from "./privacy-client";

interface RequestRow {
  id: string; mobile: string; kind: "access" | "correction" | "removal"; status: string; result: string | null;
  due_on: string; created_at: string; done_at: string | null; overdue: boolean; removed: boolean;
}

const RESULT: Record<string, string> = {
  file_given: "File given", corrected: "Corrected", removed: "Removed", no_record: "No record for this mobile", open_visit: "Refused: open {visit}",
};

/** Settings, Privacy (07 §5): the data requests log with a 30-day due date per request. */
export async function PrivacySection({ ctx, page }: { ctx: ShellContext; page: number }) {
  const t = createT(ctx.labels);
  const r = await rpc<{ rows: RequestRow[]; open: number }>("data_requests_list", { p_page: page - 1 });
  const rows = r.ok ? r.data.rows.slice(0, 50) : [];
  const more = r.ok && r.data.rows.length > 50;
  return (
    <div className="flex flex-col gap-4">
      <Panel title="New data request" meta={t("By mobile · due in 30 days · every step is audited")}>
        <OpenRequestForm countryCode={ctx.organisation.countryCode} />
        <p className="mt-3 text-caption text-ink-3">
          {t("Access gives a file of everything held for the mobile. Correction is done with the normal edit in the register, then marked done here. Removal deletes the mobile and every name under it, its pending messages and notes, and cancels future {booking_plural}; {visit_plural} stay in the reports without a name. Removal cannot be undone.")}
        </p>
      </Panel>
      <Panel title="Data requests" meta={r.ok ? `${r.data.open} open` : undefined} bodyClassName="">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-table">
            <thead>
              <tr className="h-10 bg-sunken text-left text-caption font-medium text-ink-3">
                <th className="px-3.5">Mobile</th><th className="px-3.5">Request</th><th className="px-3.5">Received</th>
                <th className="px-3.5">Due</th><th className="px-3.5">Status</th><th className="px-3.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.id} className="border-b border-line">
                  <td className="figures h-11.5 px-3.5">{x.mobile}</td>
                  <td className="px-3.5 capitalize">{x.kind}</td>
                  <td className="figures px-3.5 text-ink-2">{x.created_at.slice(0, 10)}</td>
                  <td className={`figures px-3.5 ${x.overdue ? "text-bad" : "text-ink-2"}`}>{x.due_on}</td>
                  <td className="px-3.5">{x.status === "open" ? (x.overdue ? "Overdue" : "Open") : t(RESULT[x.result ?? ""] ?? x.status)}</td>
                  <td className="px-3.5 text-right">{x.status === "open" ? <RequestActions id={x.id} kind={x.kind} /> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? <p className="flex h-30 items-center justify-center text-table text-ink-3">No data requests yet.</p> : null}
        </div>
        <div className="flex items-center gap-2 border-t border-line px-4 py-3">
          <span className="flex-1 text-caption text-ink-3">Page {page}</span>
          {page > 1 ? <a className="qd-btn qd-btn--secondary qd-btn--sm" href={`/settings/privacy?page=${page - 1}`}>Previous</a> : null}
          {more ? <a className="qd-btn qd-btn--secondary qd-btn--sm" href={`/settings/privacy?page=${page + 1}`}>Next</a> : null}
        </div>
      </Panel>
    </div>
  );
}
