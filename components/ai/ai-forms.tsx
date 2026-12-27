"use client";

import { useActionState, useId, useRef, useSyncExternalStore } from "react";
import type { ActionState } from "@/lib/admin/actions";
import { disconnectAiAction, setMyAiAccessAction, setRoleAiAssistantAction } from "@/lib/ai/actions";
import { FormStatus } from "@/components/ui/form-status";

const ACTIONS = { my: setMyAiAccessAction, role: setRoleAiAssistantAction } as const;

const never = () => () => {};

/**
 * One AI switch that saves as soon as it is flipped (§22.5 the role's "AI assistant (MCP)"
 * tick, §22.6 the user's own switch). Switching Off ends the matching connections at once.
 * It can be pressed only once the page listens: an earlier press would show a choice that nobody saved.
 */
export function AiSwitch({ kind, checked, label, help, roleId, disabled, testId }: {
  kind: keyof typeof ACTIONS; checked: boolean; label: string; help?: string; roleId?: string; disabled?: boolean; testId?: string;
}) {
  const [state, action, pending] = useActionState(ACTIONS[kind], {} as ActionState);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  const listening = useSyncExternalStore(never, () => true, () => false);
  return (
    <form ref={form} action={action} className="flex flex-col gap-1" data-testid={testId}>
      {roleId ? <input type="hidden" name="role_id" value={roleId} /> : null}
      <label htmlFor={id} className="flex items-center justify-between gap-4">
        <span className="min-w-0">
          <span className="block text-table font-medium text-ink">{label}</span>
          {help ? <span className="block text-caption text-ink-3">{help}</span> : null}
        </span>
        <input id={id} type="checkbox" name="on" defaultChecked={checked} disabled={disabled || pending || !listening}
          onChange={() => form.current?.requestSubmit()} />
      </label>
      <FormStatus state={state} />
    </form>
  );
}

/** Disconnect one connection, or all (own or the whole organisation). */
export function DisconnectButton({ id, scope, label, tone = "secondary" }: {
  id?: string; scope?: "mine" | "all"; label: string; tone?: "secondary" | "ghost" | "danger";
}) {
  const [state, action, pending] = useActionState(disconnectAiAction, {} as ActionState);
  return (
    <form action={action} className="inline-flex flex-col items-start gap-1">
      {id ? <input type="hidden" name="id" value={id} /> : null}
      {scope ? <input type="hidden" name="scope" value={scope} /> : null}
      <button type="submit" className={`qd-btn qd-btn--${tone} qd-btn--sm`} disabled={pending}>{label}</button>
      {state.error ? <FormStatus state={state} /> : null}
    </form>
  );
}
