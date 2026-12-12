"use client";

import { useActionState, useState } from "react";
import type { ActionState } from "@/app/actions/admin";
import { signOutMySessionsAction, signOutSessionsAction } from "@/app/actions/sessions";
import { FormStatus } from "@/components/ui/form-status";

/** One signed-in device, already formatted on the server. */
export interface SessionView {
  id: string; userId: string; userName: string; device: string; place: string; ip: string;
  signedIn: string; lastActive: string; current: boolean;
}

/**
 * Signed-in devices (v6.1 §5.5). `own`: the user's own list, with "Sign out other devices".
 * `admin`: the Super Admin's list (one user, or the whole organisation with a user column),
 * with tick boxes, "Sign out" and, for one user, "Sign out all devices".
 */
export function SessionList({ rows, mode, userColumn, allFor, empty }: {
  rows: SessionView[]; mode: "own" | "admin"; userColumn?: string; allFor?: string; empty: string;
}) {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [state, action, pending] = useActionState(mode === "own" ? signOutMySessionsAction : signOutSessionsAction, {} as ActionState);
  const live = rows.filter((r) => !(mode === "own" && r.current));
  const toggle = (id: string) => setTicked((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const signedOut = state.ok ? `Signed out ${state.id ?? "0"} device${state.id === "1" ? "" : "s"}.` : "Saved.";

  if (!rows.length) return <p className="text-table text-ink-3">{empty}</p>;
  return (
    <form action={action} className="flex flex-col gap-3" data-testid={mode === "own" ? "my-sessions" : "sessions"}>
      <div className="overflow-x-auto" tabIndex={0}>
        <table className="w-full text-table">
          <thead>
            <tr className="text-left text-caption text-ink-3">
              <th className="w-8 py-2" scope="col"><span className="sr-only">Tick</span></th>
              {userColumn ? <th className="py-2 pr-4" scope="col">{userColumn}</th> : null}
              <th className="py-2 pr-4" scope="col">Device</th>
              <th className="py-2 pr-4" scope="col">Place</th>
              <th className="py-2 pr-4" scope="col">IP address</th>
              <th className="py-2 pr-4" scope="col">Signed in</th>
              <th className="py-2" scope="col">Last active</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => {
              const lockedOwn = mode === "own" && r.current;
              return (
                <tr key={r.id} data-testid="session-row">
                  <td className="py-2">
                    {lockedOwn ? null : (
                      <input type="checkbox" className="qd-tick" name="session_id" value={r.id} checked={ticked.has(r.id)}
                        onChange={() => toggle(r.id)} aria-label={`Tick ${r.device}`} />
                    )}
                  </td>
                  {userColumn ? <td className="py-2 pr-4">{r.userName}</td> : null}
                  <td className="py-2 pr-4">
                    {r.device}
                    {r.current ? <span className="ml-2 rounded-control bg-brand-subtle px-2 py-0.5 text-caption text-brand">This device</span> : null}
                  </td>
                  <td className="py-2 pr-4 text-ink-2">{r.place}</td>
                  <td className="figures py-2 pr-4 text-ink-2">{r.ip}</td>
                  <td className="figures py-2 pr-4">{r.signedIn}</td>
                  <td className="figures py-2">{r.lastActive}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={pending || ticked.size === 0}>Sign out</button>
        {mode === "own" && live.length ? (
          <button type="submit" formAction={(fd: FormData) => { fd.delete("session_id"); return action(fd); }}
            className="qd-btn qd-btn--ghost qd-btn--sm" disabled={pending}>Sign out other devices</button>
        ) : null}
        {mode === "admin" && allFor ? (
          <button type="submit" name="all_for" value={allFor} className="qd-btn qd-btn--ghost qd-btn--sm" disabled={pending}>Sign out all devices</button>
        ) : null}
        <FormStatus state={state} savedText={signedOut} />
      </div>
    </form>
  );
}
