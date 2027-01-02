"use client";

import { useActionState, useEffect, useState } from "react";
import { importHolidaysAction, type HolidayImportState } from "@/lib/holidays/actions";
import { HOLIDAY_REQUIRED } from "@/lib/holidays/sheet";
import { formatBusinessDate, type DateFormat } from "@/lib/time/clock";
import { keepTyped, orLineLost } from "@/lib/ui/submit";
import { toast } from "@/lib/ui/toast";
import { FormStatus } from "@/components/ui/form-status";
import { SideSheet } from "@/components/ui/side-sheet";
import { DropFile, SheetSample, WrongRows } from "./sheet-upload";

/** Holidays from a file (v8.1 §8.11): the file is looked at first and shown as it would be saved; the second press saves it. */
export function HolidayImport({ messages, sample, dateFormat, startOpen = false }: { messages: Record<string, string>; sample: string[][]; dateFormat: DateFormat; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(async (s: HolidayImportState, f: FormData) => {
    if (f.get("again")) return {}; // another file: the looked-at list goes
    // After a lost line the looked-at list and the number stay: a second press saves it once.
    const r = await orLineLost(importHolidaysAction, (was) => ({ rows: was.rows }))(s, f);
    if (r.at) setCid(crypto.randomUUID());
    if (r.ok) setOpen(false);
    return r;
  }, {} as HolidayImportState);
  useEffect(() => { if (state.ok) toast(`Saved ${state.saved ?? 0} holidays.`); }, [state]);
  const day = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? formatBusinessDate(iso, dateFormat, true) : iso);
  const found = state.ok ? undefined : state.rows;
  return (
    <>
      <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOpen(true)}>Upload a list</button>
      <SideSheet open={open} onClose={() => setOpen(false)} title="Upload holidays">
        <form onSubmit={keepTyped(action)} className="flex flex-col gap-4">
          <input type="hidden" name="cid" value={cid} />
          {found ? (
            <>
              <input type="hidden" name="rows" value={JSON.stringify(found)} />
              <p className="text-table text-ink-2">{found.length} in the file. Nothing is saved yet.</p>
              <ul className="flex max-h-96 flex-col overflow-y-auto rounded-panel border border-line" data-testid="holiday-preview" tabIndex={0}>
                {found.map((r, i) => (
                  <li key={i} className="flex flex-col border-b border-line px-3 py-2 text-table last:border-b-0">
                    <span className="font-semibold text-ink">{r.name}</span>
                    <span className="figures text-caption text-ink-2">{day(r.starts_on ?? "")}{r.ends_on && r.ends_on !== r.starts_on ? ` to ${day(r.ends_on)}` : ""} · {r.applies_to || "All"}{/^(yes|y|true|1)$/i.test(r.repeats ?? "") ? " · every year" : ""}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <DropFile label="Drop the list here or choose a file" />
              <SheetSample sample={sample} file="holidays-sample.csv" required={HOLIDAY_REQUIRED}>
                The first row holds the column names. Dates as 2027-08-15 or 15/08/2027; leave ends_on empty for one day. Repeats takes yes or no. Applies_to takes All, or the IDs with ; between them.
              </SheetSample>
            </>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="qd-btn qd-btn--primary" disabled={pending}>{found ? "Save these" : "Check the file"}</button>
            {found ? <button type="submit" name="again" value="1" formNoValidate className="qd-btn qd-btn--secondary" disabled={pending}>Choose another file</button> : null}
            <FormStatus state={state.rows && !state.error ? {} : state} />
          </div>
          <WrongRows problems={state.problems} messages={messages} />
        </form>
      </SideSheet>
    </>
  );
}
