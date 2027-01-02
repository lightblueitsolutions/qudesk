"use client";

import { useActionState, useState } from "react";
import type { ActionState } from "@/lib/admin/actions";
import { signOutMySessionsAction, signOutSessionsAction } from "@/lib/sessions/actions";
import { FormStatus } from "@/components/ui/form-status";
import { Badge, Table, Td } from "@/components/ui/panel";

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
      <div className="-mx-4 border-b border-line">
        <Table head={["", ...(userColumn ? [userColumn] : []), "Device", ...(mode === "admin" ? ["Place", "IP address"] : []), "Signed in", "Last active"]}>
          {rows.map((r) => (
            <tr key={r.id} data-testid="session-row">
              <Td>
                {mode === "own" && r.current ? null : (
                  <input type="checkbox" className="qd-tick" name="session_id" value={r.id} checked={ticked.has(r.id)}
                    onChange={() => toggle(r.id)} aria-label={`Tick ${r.device}`} />
                )}
              </Td>
              {userColumn ? <Td>{r.userName}</Td> : null}
              <Td>
                <span className="inline-flex flex-wrap items-center gap-2 font-medium">{r.device}{r.current ? <Badge tone="brand">This device</Badge> : null}</span>
                {mode === "own" ? <span className="figures block text-small text-ink-3">{[r.place, r.ip].filter(Boolean).join(" · ")}</span> : null}
              </Td>
              {mode === "admin" ? <><Td>{r.place}</Td><Td mono>{r.ip}</Td></> : null}
              <Td className="figures">{r.signedIn}</Td>
              <Td className="figures">{r.lastActive}</Td>
            </tr>
          ))}
        </Table>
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
