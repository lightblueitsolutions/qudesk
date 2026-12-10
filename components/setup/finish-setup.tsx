"use client";

import { useActionState, useState } from "react";
import type { ActionState } from "@/app/actions/admin";
import { completeSetupAction } from "@/app/actions/setup-wizard";
import { FormStatus } from "@/components/ui/form-status";

export function FinishSetup({ ready }: { ready: boolean }) {
  const [cid] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(completeSetupAction, {} as ActionState);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="cid" value={cid} />
      <button type="submit" className="qd-btn qd-btn--primary" disabled={!ready || pending} data-testid="finish-setup">Finish setup</button>
      <FormStatus state={state} />
    </form>
  );
}
