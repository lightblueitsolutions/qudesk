"use client";

import { useActionState, useState } from "react";
import { supportViewAction, type SupportState } from "@/lib/platform/actions";
import { Field, TextInput } from "@/components/ui/field";
import { FormStatus } from "@/components/ui/form-status";
import { Panel, Table, Td } from "@/components/ui/panel";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";

/** The platform console speaks in generic words; tenants rename theirs in Settings. */
const t = createT(GENERIC_LABELS);

interface SupportView {
  locations?: { id: string; code: string; name: string; time_zone: string | null }[];
  roles?: { id: string; name: string; tier: number }[];
  settings?: { level: string; scope_id: string | null; key: string; value: unknown }[];
}

/** Opens a read-only support view of one organisation. The reason is written to both audit chains. */
export function SupportForm({ orgs }: { orgs: { id: string; name: string; org_number: string }[] }) {
  const [cid, setCid] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(async (s: SupportState, f: FormData) => {
    const r = await supportViewAction(s, f);
    setCid(crypto.randomUUID());
    return r;
  }, {} as SupportState);
  const view = (state.ok ? state.view : undefined) as SupportView | undefined;
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Open a support view" meta={t("Read-only. The {organisation} sees this access in its own audit log.")}>
        <form action={action} className="grid grid-cols-1 items-end gap-4 tablet:grid-cols-[1fr_2fr_auto]">
          <input type="hidden" name="cid" value={cid} />
          <Field label="Which one">
            <select name="entity_id" className="qd-select" required>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name} · {o.org_number}</option>)}</select>
          </Field>
          <Field label="Reason"><TextInput name="reason" required minLength={5} maxLength={300} /></Field>
          <div className="flex items-center gap-3 pb-1">
            <button type="submit" className="qd-btn qd-btn--primary" disabled={pending}>Open</button>
            <FormStatus state={state} savedText="Opened." />
          </div>
        </form>
      </Panel>
      {view ? (
        <>
          <Panel title="Branches" bodyClassName="">
            <Table head={["ID", "Name", "Time zone"]}>
              {(view.locations ?? []).map((l) => <tr key={l.id}><Td mono>{l.code}</Td><Td>{l.name}</Td><Td mono>{l.time_zone ?? "—"}</Td></tr>)}
            </Table>
          </Panel>
          <Panel title="Roles" bodyClassName="">
            <Table head={["Name", "Tier"]}>
              {(view.roles ?? []).map((r) => <tr key={r.id}><Td>{r.name}</Td><Td mono>{r.tier}</Td></tr>)}
            </Table>
          </Panel>
          <Panel title="Changed settings" bodyClassName="">
            <Table head={["Level", "Key", "Value"]} empty={(view.settings ?? []).length ? undefined : "All defaults."}>
              {(view.settings ?? []).map((s, i) => <tr key={i}><Td>{s.level}</Td><Td mono>{s.key}</Td><Td mono>{JSON.stringify(s.value)}</Td></tr>)}
            </Table>
          </Panel>
        </>
      ) : null}
    </div>
  );
}
