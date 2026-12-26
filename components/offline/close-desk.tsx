"use client";

import { useEffect, useState } from "react";
import { closeDesk, setLeaving, unsentCount } from "@/lib/offline/store";

/** On the sign-in page: whoever comes here is signed out, also when it happened by itself. No name stays readable (D-0347). */
export function CloseDesk() {
  const [waiting, setWaiting] = useState(0);
  useEffect(() => { void closeDesk().then(() => setLeaving(false)).then(unsentCount).then(setWaiting).catch(() => undefined); }, []);
  return waiting ? <p role="status" className="mt-4 text-caption text-ink-3"><span className="figures">{waiting}</span> {waiting === 1 ? "check-in made without internet waits" : "check-ins made without internet wait"} on this computer. Sign in to send {waiting === 1 ? "it" : "them"}.</p> : null;
}
