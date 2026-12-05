"use client";

import { useEffect, useRef, useState } from "react";
import { deleteClipAction, testVoiceAction, uploadClipAction } from "@/app/actions/displays";
import { useNow } from "@/components/calling/use-now";
import { Modal } from "@/components/ui/modal";
import { playlist, type TenantClip } from "@/lib/tv/voice";

/** "12 s ago" for a heartbeat. */
function ago(iso: string | null, now: number): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}

/**
 * Display preview (ux-spec 10.8): the TV board exactly as the device renders it, framed at
 * 1920 x 1080 and scaled to the dialog, with heartbeat, bound counters and Test voice.
 */
export function DisplayPreview({ id, name, paired, lastHeartbeat, counters, layout, privacy, languages }: {
  id: string; name: string; paired: boolean; lastHeartbeat: string | null; counters: string; layout: string; privacy: string; languages: string;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [scale, setScale] = useState(0.4);
  const box = useRef<HTMLDivElement>(null);
  const now = useNow();
  useEffect(() => {
    if (!open) return;
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / 1920));
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);
  return (
    <>
      <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => { setNote(null); setOpen(true); }}>Preview</button>
      <Modal open={open} onClose={() => setOpen(false)} size="lg" title={name}
        footer={<>
          <button type="button" className="qd-btn qd-btn--secondary" disabled={!paired} onClick={async () => {
            const r = await testVoiceAction(id);
            setNote(r.ok ? "Test call sent. The TV plays it within a few seconds." : r.error);
          }}>Test voice</button>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOpen(false)}>Close</button>
        </>}>
        <div className="flex flex-col gap-3">
          <div ref={box} className="relative w-full overflow-hidden rounded-control border border-line" style={{ aspectRatio: "16 / 9" }}>
            {open ? (
              <iframe src={`/tv/preview/${id}`} title={`${name} preview`} className="absolute top-0 left-0 origin-top-left border-0"
                style={{ width: 1920, height: 1080, transform: `scale(${scale})` }} />
            ) : null}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-table">
            <dt className="text-ink-3">Pairing</dt><dd>{paired ? "Paired" : "Not paired"}</dd>
            <dt className="text-ink-3">Heartbeat</dt><dd className="figures">{paired ? ago(lastHeartbeat, now) : "—"}</dd>
            <dt className="text-ink-3">Shows</dt><dd>{counters || "—"}</dd>
            <dt className="text-ink-3">Layout</dt><dd>{layout}</dd>
            <dt className="text-ink-3">Privacy</dt><dd>{privacy}</dd>
            <dt className="text-ink-3">Voice</dt><dd>{languages}</dd>
          </dl>
          {note ? <p className="text-body text-ink-2" role="status">{note}</p> : null}
        </div>
      </Modal>
    </>
  );
}

export interface ClipRow { id: string; language: string; clip_key: string; url: string }

/** The organisation's own voice recordings (03 §12): one per clip and language, counter names included. */
export function VoiceClips({ clips, counters, labels }: {
  clips: ClipRow[]; counters: { id: string; name: string }[]; labels: { language: Record<string, string>; keys: { id: string; label: string }[] };
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const keyLabel = (k: string) => labels.keys.find((x) => x.id === k)?.label ?? (k.startsWith("n/") ? `Number ${k.slice(2)}` : k);
  return (
    <div className="flex flex-col gap-4 p-4">
      <form className="flex flex-wrap items-end gap-3" onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        const num = String(fd.get("number") ?? "").trim();
        if (fd.get("clip_key") === "number") {
          if (!/^\d{1,3}$/.test(num)) { setMsg("Enter a number from 0 to 999."); return; }
          fd.set("clip_key", `n/${Number(num)}`);
        }
        setBusy(true);
        const r = await uploadClipAction(fd);
        setBusy(false);
        setMsg(r.ok ? "Saved. TVs use it from their next read." : r.error);
        if (r.ok) form.reset();
      }}>
        <label className="qd-field"><span className="qd-label">Language</span>
          <select name="language" className="qd-input" defaultValue="en">
            {Object.entries(labels.language).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="qd-field"><span className="qd-label">Clip</span>
          <select name="clip_key" className="qd-input" defaultValue={counters[0] ? `counter/${counters[0].id}` : "phrase/token_number"}>
            {counters.map((c) => <option key={c.id} value={`counter/${c.id}`}>{c.name}</option>)}
            {labels.keys.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            <option value="number">A number…</option>
          </select>
        </label>
        <label className="qd-field"><span className="qd-label">Number</span><input name="number" inputMode="numeric" className="qd-input figures w-20" maxLength={3} /></label>
        <label className="qd-field"><span className="qd-label">Recording</span><input name="file" type="file" accept="audio/*" required className="qd-input" /></label>
        <button type="submit" className="qd-btn qd-btn--primary" disabled={busy}>Upload</button>
      </form>
      {msg ? <p className="text-body text-ink-2" role="status">{msg}</p> : null}
      <table className="w-full border-collapse text-table">
        <thead><tr className="border-b border-line bg-sunken text-left text-caption text-ink-3"><th className="h-9 px-3 font-medium">Clip</th><th className="px-3 font-medium">Language</th><th className="px-3 font-medium">Listen</th><th /></tr></thead>
        <tbody>
          {clips.length === 0 ? <tr><td colSpan={4} className="px-3 py-4 text-ink-3">No recordings yet. TVs use the built-in voice.</td></tr> : clips.map((c) => (
            <tr key={c.id} className="h-11 border-b border-line last:border-0">
              <td className="px-3">{c.clip_key.startsWith("counter/") ? counters.find((x) => `counter/${x.id}` === c.clip_key)?.name ?? "—" : keyLabel(c.clip_key)}</td>
              <td className="px-3">{labels.language[c.language] ?? c.language}</td>
              <td className="px-3"><audio controls preload="none" src={c.url} className="h-8" /></td>
              <td className="px-3 text-right">
                <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" disabled={busy} onClick={async () => {
                  setBusy(true);
                  const r = await deleteClipAction(c.id);
                  setBusy(false);
                  setMsg(r.ok ? "Removed. TVs go back to the built-in clip." : r.error);
                }}>Remove</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Test voice, right in the display's row (owner request, D-0106). "Play here" speaks a sample
 * call ("token 23" to this display's first counter) in this browser, in the display's
 * languages; "On the TV" asks the paired TV to speak it within a few seconds.
 */
export function VoiceTest({ id, paired, languages, counter, clips }: {
  id: string; paired: boolean; languages: string[]; counter: { id: string; number: number } | null; clips: TenantClip[];
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const playHere = async () => {
    setBusy(true);
    setNote("Playing…");
    const urls = playlist({ seq: 0, number: 23, letter: null, counter_id: counter?.id ?? "", counter_number: counter?.number ?? 1, recall: 0 },
      { base: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", languages, repeat: 1, tenant: clips });
    let missing = 0;
    for (const u of urls) {
      try {
        await new Promise<void>((resolve, reject) => {
          const a = new Audio(u);
          a.onended = () => resolve();
          a.onerror = () => reject(new Error("clip"));
          a.play().catch(reject);
        });
      } catch { missing++; }
    }
    setBusy(false);
    setNote(missing ? `${missing} of ${urls.length} clips did not play.` : "Played in this browser.");
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={busy} onClick={playHere} data-testid="voice-play-here">Test voice here</button>
      <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={!paired || busy} title={paired ? undefined : "Pair the TV first"} onClick={async () => {
        const r = await testVoiceAction(id);
        setNote(r.ok ? "Sent. The TV speaks it within a few seconds." : r.error);
      }}>Test voice on TV</button>
      {note ? <span className="text-caption text-ink-2" role="status">{note}</span> : null}
    </span>
  );
}
