"use client";

import { useEffect, useState } from "react";
import { displayPreviewAction } from "@/app/actions/displays";
import { TvBoard, type PairedFeed } from "./tv-screen";

const stamp = () => Date.now();

/** Re-reads the display's board every 20 seconds while visible (v6 §13.3 A21); never speaks (Test voice plays on the TV). */
export function TvPreview({ displayId }: { displayId: string }) {
  const [feed, setFeed] = useState<PairedFeed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skew, setSkew] = useState(0);
  useEffect(() => {
    let live = true;
    const read = async () => {
      const r = await displayPreviewAction(displayId);
      if (!live) return;
      if (r.ok) { setFeed(r.data as PairedFeed); setSkew(Date.parse((r.data as PairedFeed).now) - stamp()); setError(null); } else setError(r.error);
    };
    void read();
    const tick = () => { if (document.visibilityState === "visible") void read(); };
    const h = window.setInterval(tick, 20_000);
    document.addEventListener("visibilitychange", tick);
    return () => { live = false; window.clearInterval(h); document.removeEventListener("visibilitychange", tick); };
  }, [displayId]);
  if (!feed) return <main className="qd-tvs"><div className="qd-tvs__centre"><p className="qd-tvs__muted">{error ?? "Loading…"}</p></div></main>;
  return <TvBoard feed={feed} offline={!!error} flash={false} now={stamp() + skew} soundOn onUnlock={() => undefined} />;
}
