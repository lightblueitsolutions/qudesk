"use client";

import { useEffect, useRef, useState } from "react";
import { deleteClipAction, testVoiceAction, uploadClipAction } from "@/lib/displays/actions";
import { useNow } from "@/components/calling/use-now";
import { Modal } from "@/components/ui/modal";
import { VOICE_FILES } from "@/lib/app-files/files";
import { BuiltInVoice } from "@/lib/tv/built-in-voice";
import { playSound } from "@/lib/tv/play-clip";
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
  const [clip, setClip] = useState(counters[0] ? `counter/${counters[0].id}` : "phrase/token_number");
  const keyLabel = (k: string) => labels.keys.find((x) => x.id === k)?.label ?? (k.startsWith("n/") ? `Number ${k.slice(2)}` : k);
  return (
    <div className="flex flex-col">
      <form className="grid grid-cols-1 gap-4 p-4 tablet:grid-cols-2" onSubmit={async (e) => {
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
        <label className="qd-field"><span className="qd-label">What the clip says</span>
          <select name="clip_key" className="qd-select" value={clip} onChange={(e) => setClip(e.target.value)}>
            {counters.length ? (
              <optgroup label="Names">
                {counters.map((c) => <option key={c.id} value={`counter/${c.id}`}>{c.name}</option>)}
              </optgroup>
            ) : null}
            <optgroup label="Words">
              {labels.keys.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
              <option value="number">A number…</option>
            </optgroup>
          </select>
        </label>
        <label className="qd-field"><span className="qd-label">Language</span>
          <select name="language" className="qd-select" defaultValue="en">
            {Object.entries(labels.language).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {clip === "number" ? (
          <label className="qd-field"><span className="qd-label">Number</span>
            <input name="number" inputMode="numeric" className="qd-input figures w-28" maxLength={3} placeholder="0–999" />
          </label>
        ) : null}
        <label className="qd-field tablet:col-span-2"><span className="qd-label">Recording</span>
          <input name="file" type="file" accept="audio/*" required
            className="block w-full text-table text-ink-2 file:mr-3 file:h-9 file:cursor-pointer file:rounded-control file:border file:border-solid file:border-line-control file:bg-surface file:px-3 file:text-small file:font-semibold file:text-ink hover:file:bg-hover" />
          <span className="qd-help">A short MP3 or WAV of one person saying just these words.</span>
        </label>
        <div className="flex flex-wrap items-center gap-3 tablet:col-span-2">
          <button type="submit" className="qd-btn qd-btn--primary" disabled={busy}>Upload clip</button>
          {msg ? <p className="text-table text-ink-2" role="status">{msg}</p> : null}
        </div>
      </form>
      <div className="border-t border-line">
        {clips.length === 0 ? (
          <p className="px-4 py-6 text-center text-table text-ink-3">No recordings yet. TVs use the built-in voice.</p>
        ) : (
          <div className="overflow-x-auto" tabIndex={0}>
            <table className="w-full border-collapse text-table">
              <thead><tr className="border-b border-line bg-sunken text-left text-caption text-ink-3"><th className="h-10 pl-4 pr-3 font-semibold">Clip</th><th className="px-3 font-semibold">Language</th><th className="px-3 font-semibold">Listen</th><th className="pr-4" /></tr></thead>
              <tbody>
                {clips.map((c) => (
                  <tr key={c.id} className="h-11.5 border-b border-line last:border-0">
                    <td className="pl-4 pr-3 font-semibold">{c.clip_key.startsWith("counter/") ? counters.find((x) => `counter/${x.id}` === c.clip_key)?.name ?? "—" : keyLabel(c.clip_key)}</td>
                    <td className="px-3 text-ink-2">{labels.language[c.language] ?? c.language}</td>
                    <td className="px-3"><audio controls preload="none" src={c.url} className="h-8" /></td>
                    <td className="pr-4 text-right">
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
        )}
      </div>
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
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    const voice = new BuiltInVoice({ base, files: VOICE_FILES });
    const sample = playlist({ seq: 0, number: 23, letter: null, counter_id: counter?.id ?? "", counter_number: counter?.number ?? 1, recall: 0 },
      { base, languages, repeat: 1, tenant: clips });
    let missing = 0;
    for (const s of await voice.sounds(sample)) {
      try { if (s) await playSound(s); else missing++; } catch { missing++; }
    }
    setBusy(false);
    setNote(missing ? `${missing} of ${sample.length} clips did not play.` : "Played in this browser.");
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
