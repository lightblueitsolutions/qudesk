import { Plus } from "lucide-react";
import { deleteRecordAction, saveRecordAction } from "@/lib/setup/actions";
import { listReasons, type ReasonRow } from "@/lib/reasons/data";
import { REASON_TYPES } from "@/lib/reasons/types";
import { seesAllLocations } from "@/lib/admin/data";
import type { ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { appliesText } from "@/lib/settings/applies";
import { screenById } from "@/lib/settings/screens";
import { DataTable } from "@/components/ui/data-table";
import { Field, TextInput } from "@/components/ui/field";
import { Td } from "@/components/ui/panel";
import { AppliesTo } from "./applies-to";
import { Select, Toggle } from "./fields";
import { InactiveMasters } from "./inactive-masters";
import { EmptyNote, Primary, RowActions, SettingsCard, SettingsPage } from "./layout";
import { ACTIVE_OR_NOT, ListSearch } from "./list-search";
import { RecordSheet } from "./record-sheet";

/** Reasons (v8.1 §8.13, D-0462): one list for each kind of action that asks for one. */
export async function ReasonsSection({ ctx, q, show }: { ctx: ShellContext; q: string; show: string }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const mayEdit = can("reasons.manage");
  const mayRemove = can("reasons.delete");
  const inactive = show === "inactive";
  const [all, mayAll] = await Promise.all([listReasons(), ctx.user.isSuperAdmin || seesAllLocations(ctx.user.id)]);
  const names = new Map(ctx.locations.map((l) => [l.id, l.shortName]));
  const words = q.trim().toLowerCase();
  const save = saveRecordAction.bind(null, "reason");
  const remove = deleteRecordAction.bind(null, "reason");
  const mayChange = (r: ReasonRow) => mayAll || (!!r.location_ids && r.location_ids.every((id) => names.has(id)));

  const fields = (r?: ReasonRow) => (
    <>
      {r ? null : <Field label="Used for"><Select name="type" options={REASON_TYPES.map((x) => ({ id: x.key, label: t(x.title) }))} value={REASON_TYPES[0].key} /></Field>}
      <Field label="Reason" help={t("Records keep the words of the day. Don't write the name of a {person}.")}><TextInput name="name" defaultValue={r?.name} required maxLength={100} /></Field>
      {r?.is_other ? <p className="text-small text-ink-2">Always asks for a note, and is always last in the list.</p> : (
        <>
          <Toggle name="needs_note" checked={r?.needs_note ?? false} label="Needs a note" />
          <Field label="Place in the list (optional)" help="1 comes first. Without a number: by name, after those with one."><TextInput name="sort" type="number" min={1} max={99} defaultValue={r?.sort ?? ""} className="figures w-24" /></Field>
        </>
      )}
      <AppliesTo ctx={ctx} all={r ? !r.location_ids : mayAll} ids={r?.location_ids ?? []} mayAll={mayAll} />
    </>
  );

  return (
    <SettingsPage title={screenById("reasons")!.name} description={t(screenById("reasons")!.description)} scope="Every change is audited">
      <ListSearch path="/settings/reasons" q={q} show={inactive ? "inactive" : ""} label="Search reasons" options={ACTIVE_OR_NOT}
        add={mayEdit ? <RecordSheet title="Add reason" triggerLabel={<><Plus size={16} aria-hidden />Add reason</>} triggerClass="qd-btn qd-btn--primary" save={save}>{fields()}</RecordSheet> : null} />
      {inactive ? <SettingsCard flush><InactiveMasters ctx={ctx} kind="reason" q={q} open empty={<EmptyNote>No inactive reasons.</EmptyNote>} /></SettingsCard> : null}
      {inactive ? null : REASON_TYPES.map((x) => {
        const rows = all.filter((r) => r.type === x.key && (!words || r.name.toLowerCase().includes(words)));
        return (
          <SettingsCard key={x.key} title={t(x.title)} flush>
            <DataTable testId={`reasons-${x.key}`} head={["Reason", "Note", "Applies to", ""]} rows={rows} keyOf={(r) => r.id} empty={words ? "Nothing found." : "No reasons yet."}
              row={(r) => (
                <>
                  <Td><Primary>{r.name}</Primary></Td>
                  <Td nowrap className="text-ink-2">{r.needs_note ? "Needed" : "If wanted"}</Td>
                  <Td className="text-ink-2">{appliesText(r.location_ids, names, t("All {location_plural}"), t("other {location_plural}"))}</Td>
                  <Td><RowActions>{mayChange(r) ? (
                    <RecordSheet title="Reason" triggerLabel={mayEdit ? "Edit" : "View"} id={r.id} save={save} master="reason" remove={mayRemove ? remove : undefined} canEdit={mayEdit}>{fields(r)}</RecordSheet>
                  ) : null}</RowActions></Td>
                </>
              )} />
          </SettingsCard>
        );
      })}
    </SettingsPage>
  );
}
