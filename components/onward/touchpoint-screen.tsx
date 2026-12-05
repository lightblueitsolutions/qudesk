"use client";

import { Printer } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { tapAction } from "@/app/actions/onward";
import { UndoBar, type UndoItem } from "@/components/arrival/undo-bar";
import { BookToken, type BookTokenProps } from "@/components/booking/book-token";
import { useLive } from "@/components/calling/use-live";
import { createT, type Labels } from "@/lib/labels/format";
import { printInFrame, tokenPrintUrl } from "@/lib/print/print-frame";
import { formatTimeOf, type TimeFormat } from "@/lib/time/clock";
import { Matches, TokenSearchField, useTokenSearch } from "./token-search";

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
    <div className="grid gap-4 narrow:grid-cols-[minmax(0,1fr)_360px]" data-testid="touchpoint">
      <section className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-5">
        <TokenSearchField value={s.q} onChange={s.setQ} placeholder={t("{Token} number")} inputRef={input} />
        <Matches found={s.found} chosen={m?.visit_id ?? null} onChoose={s.choose} />
        <div className="qd-card-ctx min-h-20" aria-live="polite">
          {m ? (
            <>
              <p className="flex items-baseline justify-between gap-3">
                <span className="text-counter font-semibold"><span className="figures">{m.token}</span>{m.person_name ? ` · ${m.person_name}` : ""}</span>
                <span className="figures text-caption text-ink-3">{m.phone ?? ""}</span>
              </p>
              <p className="text-small text-ink-3">Checked in {time(m.checked_in_at)}{m.provider_name ? ` · ${m.provider_name}` : ""}</p>
              {already ? <p className="mt-1 text-small text-warn">Already logged at {time(already.at)}.</p> : null}
            </>
          ) : s.q.trim() ? (
            <p className="text-ink-3">{t("No checked-in {token} {n} today.", { n: s.q.trim() })}</p>
          ) : (
            <p className="text-ink-3">{t("Type a {token} number.")}</p>
          )}
        </div>
        <div className="flex flex-col items-center gap-3">
          <button type="button" className="qd-big" onClick={() => void log()} disabled={!m || busy} aria-busy={busy} data-testid="big-action" aria-keyshortcuts="Enter">
            {already ? "Log again" : t("Log {visit}")}<span className="qd-big__hint">Enter</span>
          </button>
          <div className="flex flex-wrap justify-center gap-2">
            {view.can_reprint && canReprintPermission ? (
              <button type="button" className="qd-btn qd-btn--secondary" disabled={!m} onClick={() => m && printInFrame(tokenPrintUrl(m.visit_id, true))}>
                <Printer size={16} aria-hidden /> {t("Reprint {token}")}
              </button>
            ) : null}
            {view.can_book && booking ? <BookToken labels={labels} variant="inline" {...booking} /> : null}
          </div>
          {error ? <p className="text-body text-bad" role="alert">{error}</p> : null}
        </div>
      </section>

      <aside className="rounded-panel border border-line bg-surface">
        <h2 className="flex h-13 items-center border-b border-line px-4 text-h3 font-semibold">Today at {view.counter.name}</h2>
        {view.taps.length === 0 ? <p className="px-4 py-4 text-ink-3">Nothing logged yet today.</p> : view.taps.map((x) => (
          <div key={x.event_id} className="qd-qrow">
            <span className="qd-qrow__wait">{time(x.at)}</span>
            <span className="qd-qrow__token">{x.token}</span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-table">{x.person_name ?? ""}</span>
              <span className="text-caption text-ink-3">credit: {x.credited_provider_name ?? "none"}</span>
            </span>
          </div>
        ))}
      </aside>
      <UndoBar item={undo} onDone={(undone, err) => { setUndo(null); if (err) setError(err); if (undone) router.refresh(); }} />
    </div>
  );
}
