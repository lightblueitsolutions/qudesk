import type { MasterKind } from "@/lib/setup/master-actions";
import type { ShellContext } from "@/lib/context/types";
import { formatText } from "@/lib/labels/format";
import { rpc } from "@/lib/server/rpc";
import { InactiveList, type InactiveRow } from "./inactive-list";
import { SettingsCard } from "./layout";
import { formatDateOf } from "@/lib/time/clock";

/** Reads a master's inactive records and lists them with Reactivate and Delete for good. */
export async function InactiveMasters({ ctx, kind, locationId, fallbackName, card = false }: { ctx: ShellContext; kind: MasterKind; locationId?: string; fallbackName?: string; card?: boolean }) {
  const r = await rpc<InactiveRow[]>("list_inactive_masters", { p_kind: kind, p_location_id: locationId ?? null });
  if (!r.ok || !r.data.length) return null;
  const rows = r.data.map((x) => ({ ...x, name: x.name ? formatText(x.name, ctx.labels) : (fallbackName ?? "—") }));
  const list = <InactiveList kind={kind} rows={rows} dates={Object.fromEntries(rows.map((x) => [x.id, formatDateOf(x.inactive_at, ctx.clock)]))} />;
  return card ? <SettingsCard flush>{list}</SettingsCard> : list;
}
