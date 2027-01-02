"use client";

import { useState, type ReactNode } from "react";

import { LINE_LOST } from "@/lib/arrival/attempts";

type Answer<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };
export type Send = <T>(call: () => Promise<Answer<T>>, done: (data: T) => void) => Promise<string | null>;

/**
 * Something that is sent once. When no answer came, it may have arrived: `again` then sends exactly the same
 * once more, whatever has changed on the screen since, until there is an answer. Both give the message to show.
 */
export function useSend(): { send: Send; again: (() => Promise<string | null>) | null } {
  const [again, setAgain] = useState<(() => Promise<string | null>) | null>(null);
  const send: Send = async (call, done) => {
    const r = await call().catch(() => null);
    const answered = r !== null && (r.ok || r.code !== "unreachable");
    setAgain(answered ? null : () => () => send(call, done));
    if (r?.ok) { done(r.data); return null; }
    return r ? r.error : LINE_LOST;
  };
  return { send, again };
}

/** The fields of a pop-up, held still while something is sent and until it is answered. */
export function Held({ on, children }: { on: boolean; children: ReactNode }) {
  return <fieldset disabled={on} className="contents">{children}</fieldset>;
}
