"use client";

import { Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { testVoiceAction } from "@/lib/displays/actions";

/** The TV board framed at 1920 x 1080 and scaled to the panel width (ux-spec 10.8). */
export function DisplayFrame({ id, name }: { id: string; name: string }) {
  const [scale, setScale] = useState(0.4);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / 1920));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="relative w-full overflow-hidden rounded-panel border border-line shadow-card" style={{ aspectRatio: "16 / 9" }}>
      <iframe src={`/tv/preview/${id}`} title={`${name} preview`} className="absolute top-0 left-0 origin-top-left border-0"
        style={{ width: 1920, height: 1080, transform: `scale(${scale})` }} />
    </div>
  );
}

/** Sends a test call to a paired TV. */
export function TestVoiceButton({ id, paired }: { id: string; paired: boolean }) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-2">
      <button type="button" className="qd-btn qd-btn--secondary" disabled={!paired} onClick={async () => {
        const r = await testVoiceAction(id);
        setNote(r.ok ? "Test call sent. The TV plays it within a few seconds." : r.error);
      }}><Volume2 size={16} aria-hidden />Test voice</button>
      {note ? <p className="text-small text-ink-3" role="status">{note}</p> : null}
    </div>
  );
}
