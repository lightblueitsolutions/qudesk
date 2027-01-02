import { unstable_rethrow } from "next/navigation";
import { startTransition, type FormEvent } from "react";
import type { ActionState } from "@/lib/admin/actions";
import { LINE_LOST } from "@/lib/arrival/attempts";

/** Sends a form by hand. React empties a form after its action answers, also when the save was refused; this way what was typed stays. */
export const keepTyped = (run: (f: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
  startTransition(() => run(f));
};

/**
 * Gives each save its number (`cid`). A second press of the same form keeps the number, so nothing is done twice. A form
 * that was changed after a refusal or a lost line gets a new one: the server answers a known number with what it did the
 * first time, and the change would be dropped and still called saved.
 */
export function numbered(): (f: FormData) => string {
  let last: { cid: string; what: string } | null = null;
  return (f) => {
    const what = JSON.stringify([...f].filter(([k]) => !k.startsWith("cid")).map(([k, v]) => [k, typeof v === "string" ? v : `${v.name} ${v.size} ${v.lastModified}`]));
    let cid = String(f.get("cid"));
    if (last && last.cid === cid && last.what !== what) f.set("cid", (cid = crypto.randomUUID()));
    last = { cid, what };
    return cid;
  };
}

/** A server action whose lost connection is said in the form, where what was typed still stands. */
export const orLineLost = <S extends ActionState>(act: (prev: S, f: FormData) => Promise<S>, kept?: (prev: S) => Partial<S>) => (prev: S, f: FormData): Promise<S> =>
  act(prev, f).catch((e: unknown) => { unstable_rethrow(e); return { ...kept?.(prev), error: LINE_LOST } as S; });

/** The same for a form that adds a record when it has no `id`: changed and sent again it would add a second one, so it says where to look. */
export const orLineLostAdding = (act: (prev: ActionState, f: FormData) => Promise<ActionState>) => async (prev: ActionState, f: FormData): Promise<ActionState> => {
  const r = await orLineLost(act)(prev, f);
  return r.error === LINE_LOST && !f.get("id") ? { error: `${LINE_LOST} Before you change anything here, look at the list: it may be saved already.` } : r;
};
