"use client";

import { useEffect, useRef, useState } from "react";
import { OfflineDesk } from "@/components/arrival/offline-desk";
import { SignOutForm } from "@/components/offline/sign-out-form";
import * as leaving from "@/lib/offline/leaving";
import { isSignedOut, loadDesk, type DeskProfile } from "@/lib/offline/store";
import { deskOpens, finishLeaving, lineState } from "@/lib/offline/sync";

const here = async () => leaving;

/** The front desk without internet: everything it shows was kept on this computer. Back online, it returns to the real one. */
export function OfflinePage() {
  const [desk, setDesk] = useState<DeskProfile | null | undefined>(undefined);
  const [out, setOut] = useState(false);
  const [slow, setSlow] = useState(false);
  const typing = useRef(false);
  useEffect(() => {
    let gone = false;
    let d: DeskProfile | null = null;
    let looking = false;
    const look = async () => {
      if (looking) return;
      looking = true;
      try { await once(); } finally { looking = false; }
    };
    const once = async () => {
      setOut(await isSignedOut().catch(() => false));
      if (gone || typing.current) return;
      const line = await lineState();
      if (line === "down" || gone || typing.current) return;
      if (await finishLeaving()) return;
      // QuDesk answers, but does the desk? Going back to a page that fails would only lead here again.
      if (line === "up" && d && !(await deskOpens(d.counter_id))) { setSlow(true); return; }
      if (gone || typing.current) return;
      gone = true;
      window.location.replace(line === "signed_out" ? "/sign-in" : d ? `/w/${d.counter_id}` : "/");
    };
    void loadDesk().catch(() => null).then((x) => { d = x; setDesk(x); return look(); });
    const timer = setInterval(() => void look(), 10_000);
    const now = () => void look();
    window.addEventListener("online", now);
    return () => { gone = true; clearInterval(timer); window.removeEventListener("online", now); };
  }, []);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-180 flex-col gap-4 p-3.5 tablet:p-6">
      <div className="flex items-center gap-3">
        <h1 className="flex-1 text-h2 font-semibold text-ink">No internet</h1>
        {desk && !out ? <SignOutForm load={here}><button type="submit" className="qd-btn qd-btn--ghost qd-btn--sm">Sign out</button></SignOutForm> : null}
      </div>
      {desk ? (
        <>
          <p className="text-body text-ink-2">{desk.organisation} · {desk.location}. This page opens the full screen again by itself when the internet is back.</p>
          {slow ? (
            <p className="text-table text-ink-3" role="status" data-testid="desk-slow">QuDesk answers, but the full screen does not open yet. <a className="text-brand underline" href={`/w/${desk.counter_id}?wait=1`}>Open it and wait</a></p>
          ) : null}
          {out ? <p className="text-table text-ink-3" role="status" data-testid="signed-out-here">You are signed out on this computer. You can go on checking people in; they are sent when somebody signs in.</p> : null}
          <OfflineDesk frame={desk} sends={false} onBusy={(open) => { typing.current = open; }} />
        </>
      ) : desk === null ? <p className="text-body text-ink-2">This computer cannot reach QuDesk. This page tries again by itself.</p> : null}
    </main>
  );
}
