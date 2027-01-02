"use client";

import { Check, CircleAlert, Printer } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { tapAction } from "@/lib/onward/actions";
import { UndoBar, type UndoItem } from "@/components/arrival/undo-bar";
import { BookToken, type BookTokenProps } from "@/components/booking/book-token";
import { Badge, Panel, Table, Td } from "@/components/ui/panel";
import { useLive } from "@/components/calling/use-live";
import { createT, type Labels } from "@/lib/labels/format";
import { printInFrame, tokenPrintUrl } from "@/lib/print/print-frame";
import { formatTimeOf, type TimeFormat } from "@/lib/time/clock";
import { Matches, useTokenSearch } from "./token-search";

export interface TouchpointView {
  counter: { id: string; name: string; location_id: string };
  can_reprint: boolean;
  can_book: boolean;
  taps: { event_id: string; at: string; visit_id: string; token: string; person_name: string | null; credited_provider_name: string | null }[];
}

const stamp = () => Date.now();

/** Touchpoint (ux-spec 10.5): find a checked-in token, log the visit with one tap. */
export function TouchpointScreen({ labels, view, timeZone, timeFormat, canReprintPermission, booking }: {
  labels: Labels; view: TouchpointView; timeZone: string; timeFormat: TimeFormat; canReprintPermission: boolean;
  booking: Omit<BookTokenProps, "labels" | "variant"> | null;
}) {
  const t = useMemo(() => createT(labels), [labels]);
  const router = useRouter();
  useLive([`counter:${view.counter.id}`]);
  const time = (iso: string) => formatTimeOf(iso, timeZone, timeFormat);
  const s = useTokenSearch(view.counter.location_id);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<UndoItem | null>(null);

  const m = s.match;
  const already = m ? view.taps.find((x) => x.visit_id === m.visit_id) : undefined;

  async function log() {
    if (!m || busy) return;
    setBusy(true);
    setError(null);
    const r = await tapAction(crypto.randomUUID(), view.counter.id, m.visit_id);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setUndo({ label: t("{Token} {n} {visit} logged", { n: m.token }), eventId: r.data.event_id, at: stamp() });
    s.reset();
    input.current?.focus();
    router.refresh();
  }
  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    onKey.current = (e) => {
      if (e.key !== "Enter" || document.querySelector("dialog[open]")) return;
      const el = e.target as HTMLElement | null;
      if (el && el.tagName === "BUTTON") return;
      e.preventDefault();
      void log();
    };
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  return (
    <div className="qd-work" data-testid="touchpoint">
      <div>
        <input ref={input} value={s.q} onChange={(e) => s.setQ(e.target.value)} placeholder="000" aria-label={t("{Token} number")} className="qd-input qd-huge"
          inputMode="search" autoComplete="off" autoFocus data-testid="token-search" />
        <Matches found={s.found} chosen={m?.visit_id ?? null} onChoose={s.choose} />
        <section className="flex min-h-26 items-center rounded-panel border border-line bg-surface px-5 py-4.5 shadow-card" aria-live="polite">
          {m ? (
            <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
              <span className="figures text-ref font-bold tracking-tight">{m.token}</span>
              <span className="min-w-0 flex-1">
                <b className="block truncate text-h2 font-semibold">{m.person_name ?? ""}</b>
                <span className="text-ink-3">Checked in {time(m.checked_in_at)}{m.provider_name ? ` · ${m.provider_name}` : ""}{m.phone ? <span className="figures"> · {m.phone}</span> : null}</span>
              </span>
              {already ? <Badge tone="warn">Already logged at {time(already.at)}</Badge> : null}
            </div>
          ) : s.q.trim() ? (
            <p className="flex items-center gap-2 text-bad"><CircleAlert size={16} aria-hidden />{t("No checked-in {token} {n} today.", { n: s.q.trim() })}</p>
          ) : (
            <p className="text-ink-3">{t("Type a {token} number.")}</p>
          )}
        </section>
        <button type="button" className="qd-big" onClick={() => void log()} disabled={!m || busy} aria-busy={busy} data-testid="big-action" aria-keyshortcuts="Enter">
          <Check size={20} aria-hidden />{already ? "Log again" : t("Log {visit}")}<kbd className="qd-kbd max-tablet:hidden" aria-hidden>Enter</kbd>
        </button>
        <div className="flex flex-wrap gap-2">
          {view.can_reprint && canReprintPermission ? (
            <button type="button" className="qd-btn qd-btn--secondary" disabled={!m} onClick={() => m && printInFrame(tokenPrintUrl(m.visit_id, true))}>
              <Printer size={16} aria-hidden /> {t("Reprint {token}")}
            </button>
          ) : null}
          {view.can_book && booking ? <BookToken labels={labels} variant="inline" {...booking} /> : null}
        </div>
        {error ? <p className="qd-msg qd-msg--danger" role="alert">{error}</p> : null}
      </div>

      <aside>
        <Panel title={`Today at ${view.counter.name}`} meta={view.taps.length ? t(view.taps.length === 1 ? "1 {visit}" : "{n} {visit_plural}", { n: view.taps.length }) : undefined} bodyClassName="">
          <Table head={[t("{Token}"), t("{Person}"), "Time", "Credit"]} empty={view.taps.length ? undefined : "Nothing logged yet today."}>
            {view.taps.map((x) => (
              <tr key={x.event_id}>
                <Td mono className="font-bold">{x.token}</Td>
                <Td>{x.person_name ?? ""}</Td>
                <Td mono>{time(x.at)}</Td>
                <Td>{x.credited_provider_name ?? "None"}</Td>
              </tr>
            ))}
          </Table>
        </Panel>
      </aside>
      <UndoBar item={undo} onDone={(undone, err) => { setUndo(null); if (err) setError(err); if (undone) router.refresh(); }} />
    </div>
  );
}
