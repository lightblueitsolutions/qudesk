"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { deleteShiftTimeAction, saveShiftTimeAction } from "@/lib/shifts/board-actions";
import { SideSheet } from "@/components/ui/side-sheet";
import { createT, type Labels } from "@/lib/labels/format";
import type { Slot } from "@/lib/shifts/board";

/**
 * Shift times editor (D-0123): the location's named time blocks with the default limits a
 * shift made on each starts with. Each limit is a number (blank = no limit) and hard
 * (refuses past it) or soft (warns, and the desk gives a reason to go past it).
 */

type Block = "hard" | "soft";
interface Draft {
  key: string; id: string | null; name: string; start: string; end: string;
  prebook_cap: string; prebook_block: Block; walkin_cap: string; walkin_block: Block; online_cap: string; online_block: Block;
}

const toDraft = (s: Slot): Draft => ({
  key: s.id ?? `${s.start}-${s.end}`, id: s.id ?? null, name: s.name ?? "", start: s.start, end: s.end,
  prebook_cap: s.caps?.prebook_cap == null ? "" : String(s.caps.prebook_cap), prebook_block: s.caps?.prebook_block ?? "soft",
  walkin_cap: s.caps?.walkin_cap == null ? "" : String(s.caps.walkin_cap), walkin_block: s.caps?.walkin_block ?? "soft",
  online_cap: s.caps?.online_cap == null ? "" : String(s.caps.online_cap), online_block: s.caps?.online_block ?? "soft",
});
const blank = (): Draft => ({
  key: crypto.randomUUID(), id: null, name: "", start: "", end: "",
  prebook_cap: "", prebook_block: "soft", walkin_cap: "", walkin_block: "soft", online_cap: "", online_block: "soft",
});

export function ShiftTimesButton({ labels, locationId, slots, savedTimes }: { labels: Labels; locationId: string; slots: Slot[]; savedTimes: number }) {
  const t = useMemo(() => createT(labels), [labels]);
  const [open, setOpen] = useState(false);
  // Saved times first; when none are saved yet, the suggested rows are offered to save as they are.
  const start = useMemo(() => (savedTimes ? slots.filter((s) => s.id) : slots).map(toDraft), [slots, savedTimes]);
  const [rows, setRows] = useState<Draft[]>(start);
  const openSheet = () => { setRows(start.length ? start : [blank()]); setOpen(true); };
  return (
    <>
      <button type="button" className="qd-btn qd-btn--secondary" onClick={openSheet} data-testid="shift-times-open">{t("{Shift} times")}</button>
      <SideSheet open={open} onClose={() => setOpen(false)} title={t("{Shift} times at this {location}")}>
        <div className="flex flex-col gap-4">
          <p className="text-caption text-ink-3">
            {t("These are the rows of the board. Each time block has default limits that a new {shift} on it starts with. Hard stops {booking_plural} past the limit; soft lets the desk go past it with a reason. Blank means no limit.")}
          </p>
          {!savedTimes ? <p className="qd-msg qd-msg--info"><span className="qd-msg__body">{t("No {shift} times saved yet. The ones below are suggested; save each one you want to keep.")}</span></p> : null}
          {rows.map((r) => (
            <TimeRow key={r.key} labels={labels} locationId={locationId} draft={r}
              onChange={(d) => setRows((xs) => xs.map((x) => (x.key === r.key ? d : x)))}
              onGone={() => setRows((xs) => xs.filter((x) => x.key !== r.key))} />
          ))}
          <button type="button" className="qd-btn qd-btn--secondary self-start" onClick={() => setRows((xs) => [...xs, blank()])} data-testid="shift-time-add">
            {t("Add a {shift} time")}
          </button>
        </div>
      </SideSheet>
    </>
  );
}

function TimeRow({ labels, locationId, draft, onChange, onGone }: { labels: Labels; locationId: string; draft: Draft; onChange: (d: Draft) => void; onGone: () => void }) {
  const t = useMemo(() => createT(labels), [labels]);
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof Draft, v: string) => { setMsg(null); onChange({ ...draft, [k]: v }); };
  const valid = /^\d{2}:\d{2}$/.test(draft.start) && /^\d{2}:\d{2}$/.test(draft.end) && draft.end !== draft.start;

  const save = () => start(async () => {
    const { key: _key, id, ...rest } = draft;
    void _key;
    const r = await saveShiftTimeAction({ ...rest, id, locationId, cid: crypto.randomUUID() });
    setMsg(r.ok ? { ok: true, text: "Saved." } : { ok: false, text: r.error ?? "" });
    if (r.ok) router.refresh();
  });
  const remove = () => start(async () => {
    if (!draft.id) return onGone();
    const r = await deleteShiftTimeAction({ id: draft.id, cid: crypto.randomUUID() });
    if (r.ok) { onGone(); router.refresh(); } else setMsg({ ok: false, text: r.error ?? "" });
  });

  const limit = (cap: "prebook_cap" | "walkin_cap" | "online_cap", block: "prebook_block" | "walkin_block" | "online_block", label: string) => (
    <div className="flex flex-col gap-1">
      <span className="text-caption text-ink-3">{label}</span>
      <div className="flex items-center gap-1">
        <input aria-label={label} inputMode="numeric" className="qd-input figures h-9 w-16" value={draft[cap]} placeholder="None"
          onChange={(e) => set(cap, e.target.value.replace(/\D/g, "").slice(0, 3))} />
        <div className="flex" role="group" aria-label={`${label}: hard or soft`}>
          {(["soft", "hard"] as const).map((b) => (
            <button key={b} type="button" className="qd-opt h-9" aria-pressed={draft[block] === b} onClick={() => set(block, b)}>
              <span>{b === "hard" ? "Hard" : "Soft"}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <fieldset className="flex flex-col gap-3 rounded-panel border border-line p-3" data-testid="shift-time-row">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-36 flex-1 flex-col gap-1 text-caption text-ink-3">Name
          <input className="qd-input h-9" value={draft.name} maxLength={40} placeholder="Morning" onChange={(e) => set("name", e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-caption text-ink-3">From
          <input type="time" className="qd-input figures h-9 w-32" value={draft.start} onChange={(e) => set("start", e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-caption text-ink-3">To
          <input type="time" className="qd-input figures h-9 w-32" value={draft.end} onChange={(e) => set("end", e.target.value)} />
        </label>
      </div>
      {valid && draft.end < draft.start ? <p className="text-caption text-ink-3">Ends on the next day.</p> : null}
      <div className="flex flex-wrap gap-4">
        {limit("prebook_cap", "prebook_block", "Pre-book limit")}
        {limit("walkin_cap", "walkin_block", t("{Walk_in} limit"))}
        {limit("online_cap", "online_block", "Online limit")}
      </div>
      <div className="flex items-center gap-2">
        <button type="button" className="qd-btn qd-btn--primary qd-btn--sm" disabled={!valid || busy} onClick={save} data-testid="shift-time-save">{draft.id ? "Save" : "Save time"}</button>
        <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" disabled={busy} onClick={remove}>{draft.id ? "Delete" : "Remove"}</button>
        {msg ? <span className={`text-caption ${msg.ok ? "text-ok" : "text-bad"}`} role={msg.ok ? "status" : "alert"}>{msg.text}</span> : null}
      </div>
    </fieldset>
  );
}
