import { phoneCodeOf, type ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { rpc } from "@/lib/server/rpc";
import { Badge } from "@/components/ui/panel";
import { SettingsCard, SettingsPage } from "./layout";
import { OpenRequestForm, RequestActions } from "./privacy-client";
import { formatBusinessDate, formatDateOf, formatPlainDate, type DateFormat } from "@/lib/time/clock";

interface RequestRow {
  id: string; mobile: string | null; reference: string | null; token: string | null; date: string | null; location_name: string | null;
  /** Set for a visitor without a mobile. */
  person_id: string | null; kind: "access" | "correction" | "removal"; status: string; result: string | null;
  due_on: string; created_at: string; done_at: string | null; overdue: boolean; removed: boolean;
}

const RESULT: Record<string, string> = {
  file_given: "File given", corrected: "Corrected", removed: "Removed", no_record: "No record found", open_visit: "Refused: open {visit}",
};

/** What the visitor was found by: the mobile, or the reference or token with its day and place. */
const askedFor = (x: RequestRow, t: ReturnType<typeof createT>, style: DateFormat) =>
  x.mobile ?? [x.reference ?? t("{Token} {n}", { n: x.token ?? "" }), x.date ? formatBusinessDate(x.date, style, true) : null, x.location_name].filter(Boolean).join(", ");

/** Audit Trail, Privacy requests tab (07 §5; v6 §8, D-0156): the data requests log with a 30-day due date per request. */
export async function PrivacySection({ ctx, page, tabs }: { ctx: ShellContext; page: number; tabs?: React.ReactNode }) {
  const t = createT(ctx.labels);
  const r = await rpc<{ rows: RequestRow[]; open: number }>("data_requests_list", { p_page: page - 1 });
  const rows = r.ok ? r.data.rows.slice(0, 50) : [];
  const more = r.ok && r.data.rows.length > 50;
  return (
    <SettingsPage title="Audit Trail"
      description={t("When a {person} asks to see, correct or remove what you hold about them, log it here. Each request is due within 30 days.")}
      scope="Every step is audited">
      {tabs}
      <SettingsCard title="Log a new request" description={t("Search by mobile number, or by {token} or {booking} reference for a {person} without one")}>
        <OpenRequestForm countryCode={phoneCodeOf(ctx)} labels={ctx.labels} locationId={ctx.currentLocation?.id ?? null}
          locations={ctx.locations.map((l) => ({ id: l.id, name: l.name }))} />
        <p className="mt-4 border-t border-line pt-3 text-caption text-ink-3">
          {t("Access gives a file of everything held for the {person}; mark it as given once they have it. Correction is done with the normal edit in the register, then marked done here. Removal deletes the mobile and every name under it, or the name of a {person} without a mobile, the pending messages and notes, and cancels future {booking_plural}; {visit_plural} stay in the reports without a name. Removal cannot be undone.")}
        </p>
      </SettingsCard>
      <SettingsCard title="Requests" description={r.ok ? `${r.data.open} open` : undefined} flush>
        <div className="overflow-x-auto" tabIndex={0}>
          <table className="w-full border-collapse text-table">
            <thead>
              <tr className="h-10 border-b border-line bg-sunken text-left text-caption font-semibold text-ink-3">
                <th className="pl-4 pr-3">Asked for</th><th className="px-3">Request</th><th className="px-3">Received</th>
                <th className="px-3">Due</th><th className="px-3">Status</th><th className="pr-4" />
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.id} className="border-b border-line">
                  <td className="figures h-11.5 whitespace-nowrap pl-4 pr-3 font-semibold">{askedFor(x, t, ctx.clock.dateFormat)}</td>
                  <td className="px-3 capitalize">{x.kind}</td>
                  <td className="figures whitespace-nowrap px-3 text-ink-2">{formatDateOf(x.created_at, ctx.clock)}</td>
                  <td className={`figures whitespace-nowrap px-3 ${x.overdue ? "text-bad" : "text-ink-2"}`}>{formatPlainDate(x.due_on, ctx.clock.dateFormat)}</td>
                  <td className="px-3">{x.status === "open" ? <Badge tone={x.overdue ? "bad" : "warn"}>{x.overdue ? "Overdue" : "Open"}</Badge> : <span className="text-ink-2">{t(RESULT[x.result ?? ""] ?? x.status)}</span>}</td>
                  <td className="whitespace-nowrap pr-4 text-right">{x.status === "open" ? <RequestActions id={x.id} kind={x.kind} personId={x.person_id} who={askedFor(x, t, ctx.clock.dateFormat)} labels={ctx.labels} /> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!r.ok ? <p className="p-4 text-table text-bad" role="alert">The requests could not be read. Refresh to try again.</p>
            : rows.length === 0 ? <p className="flex h-24 items-center justify-center text-table text-ink-3">No data requests yet.</p> : null}
        </div>
        <div className="flex items-center gap-2 border-t border-line px-4 py-3">
          <span className="flex-1 text-caption text-ink-3">Page {page}</span>
          {page > 1 ? <a className="qd-btn qd-btn--secondary qd-btn--sm" href={`/settings/audit?tab=privacy&page=${page - 1}`}>Previous</a> : null}
          {more ? <a className="qd-btn qd-btn--secondary qd-btn--sm" href={`/settings/audit?tab=privacy&page=${page + 1}`}>Next</a> : null}
        </div>
      </SettingsCard>
    </SettingsPage>
  );
}
