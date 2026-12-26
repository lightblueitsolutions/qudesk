"use client";

import { useEffect, useState } from "react";
import { closeDesk, hasLeft, isLeaving, unsentCount } from "@/lib/offline/store";
import { endSession } from "@/lib/offline/sync";

/** On the sign-in page: whoever comes here is signed out, also when it happened by itself. No name stays readable (D-0347). */
export function CloseDesk() {
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    void closeDesk().then(unsentCount).then(setWaiting).catch(() => undefined);
    // This page also opens while the sign-in service does not answer: then an earlier sign-out may still have to be done.
    let gone = false;
    const finish = async () => {
      if (gone || !(await isLeaving().catch(() => false))) return;
      if (await endSession()) await hasLeft();
      else setTimeout(() => void finish(), 10_000);
    };
    void finish();
    return () => { gone = true; };
  }, []);
  return waiting ? <p role="status" className="mt-4 text-caption text-ink-3"><span className="figures">{waiting}</span> {waiting === 1 ? "check-in made without internet waits" : "check-ins made without internet wait"} on this computer. Sign in to send {waiting === 1 ? "it" : "them"}.</p> : null;
}
