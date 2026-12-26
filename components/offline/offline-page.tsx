"use client";

import { useEffect, useRef, useState } from "react";
import { OfflineDesk } from "@/components/arrival/offline-desk";
import { loadDesk, type DeskProfile } from "@/lib/offline/store";
import { siteAnswers } from "@/lib/offline/sync";

/** The front desk without internet: everything it shows was kept on this computer. Back online, it returns to the real one. */
export function OfflinePage() {
  const [desk, setDesk] = useState<DeskProfile | null | undefined>(undefined);
  const typing = useRef(false);
  useEffect(() => {
    let gone = false;
    let d: DeskProfile | null = null;
    const back = async () => {
      if (gone || typing.current || !(await siteAnswers()) || typing.current) return;
      gone = true;
      window.location.replace(d ? `/w/${d.counter_id}` : "/");
    };
    void loadDesk().catch(() => null).then((x) => { d = x; setDesk(x); return back(); });
    const timer = setInterval(() => void back(), 10_000);
    const now = () => void back();
    window.addEventListener("online", now);
    return () => { gone = true; clearInterval(timer); window.removeEventListener("online", now); };
  }, []);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-180 flex-col gap-4 bg-page p-6">
      <h1 className="font-display text-h1 text-ink">No internet</h1>
      {desk ? (
        <>
          <p className="text-body text-ink-2">{desk.organisation} · {desk.location}. This page opens the full screen again by itself when the internet is back.</p>
          <OfflineDesk frame={desk} sends={false} onBusy={(open) => { typing.current = open; }} />
        </>
      ) : desk === null ? <p className="text-body text-ink-2">This computer cannot reach QuDesk. This page tries again by itself.</p> : null}
    </main>
  );
}
