"use client";

import { useActionState, useId, useRef } from "react";
import type { ActionState } from "@/lib/admin/actions";
import { disconnectAiAction, setAiAssistantAccessAction, setMyAiAccessAction, setRoleAiAssistantAction } from "@/lib/ai/actions";
import { FormStatus } from "@/components/ui/form-status";

const ACTIONS = { tenant: setAiAssistantAccessAction, my: setMyAiAccessAction, role: setRoleAiAssistantAction } as const;

/**
 * One AI switch that saves as soon as it is flipped (§22.4 organisation switch, §22.5 role
 * setting, §22.6 My AI access). Switching Off ends the matching connections at once.
 */
export function AiSwitch({ kind, checked, label, help, roleId, disabled, testId }: {
  kind: keyof typeof ACTIONS; checked: boolean; label: string; help?: string; roleId?: string; disabled?: boolean; testId?: string;
}) {
  const [state, action, pending] = useActionState(ACTIONS[kind], {} as ActionState);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  return (
    <form ref={form} action={action} className="flex flex-col gap-1" data-testid={testId}>
      {roleId ? <input type="hidden" name="role_id" value={roleId} /> : null}
      <label htmlFor={id} className="flex items-center justify-between gap-4">
        <span className="min-w-0">
          <span className="block text-table font-medium text-ink">{label}</span>
          {help ? <span className="block text-caption text-ink-3">{help}</span> : null}
        </span>
        <input id={id} type="checkbox" name="on" defaultChecked={checked} disabled={disabled || pending}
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
