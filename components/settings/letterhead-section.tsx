import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getOrganisation, listLocations, seesAllLocations } from "@/lib/admin/data";
import type { ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { deleteLetterheadAction } from "@/lib/print/letterhead-actions";
import { headOf, letterheadFor, listLetterheads } from "@/lib/print/letterhead-data";
import { screenById } from "@/lib/settings/screens";
import { ActionButton } from "@/components/ui/action-button";
import { DataTable } from "@/components/ui/data-table";
import { Td } from "@/components/ui/panel";
import { EmptyNote, Primary, RowActions, SettingsCard, SettingsPage } from "./layout";
import { LetterheadForm } from "./letterhead-form";
import { ListSearch } from "./list-search";

const PATH = "/settings/letterhead";
const ORG = "organisation";

/** Letterhead (v8.1 §8.14, D-0463): the organisation's own, and which {location_plural} have one that differs. */
export async function LetterheadSection({ ctx, of, q, show }: { ctx: ShellContext; of: string; q: string; show: string }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const mayEdit = can("letterheads.manage");
  const [org, locations, rows, mayAll] = await Promise.all([getOrganisation(), listLocations(), listLetterheads(), ctx.user.isSuperAdmin || seesAllLocations(ctx.user.id)]);
  if (!org) return null;
  const screen = screenById("letterhead")!;

  const loc = locations.find((l) => l.id === of);
  if (loc || of === ORG) {
    // The organisation's own is shown on the {location} the reader works at.
    const example = loc ?? locations.find((l) => l.id === ctx.currentLocation?.id) ?? locations[0];
    const own = loc && rows.some((r) => r.location_id === loc.id);
    const canEdit = mayEdit && (loc ? true : mayAll);
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <Link href={PATH} className="inline-flex w-fit items-center gap-1.5 text-small text-ink-3 hover:text-ink"><ArrowLeft size={14} aria-hidden />All letterheads</Link>
        <SettingsPage title={loc ? loc.name : t("{Organisation} letterhead")}
          description={loc ? t("What you change here is this {location}'s own. Everything you leave as it is follows the {organisation}'s letterhead.") : t("For every {location} without its own.")}
          scope={canEdit ? "Every change is audited" : loc ? "You can look, not change." : t("Only someone who works at all {location_plural} can change it.")}
          actions={own && can("letterheads.delete") ? <ActionButton action={deleteLetterheadAction} fields={{ id: loc.id }} done={t("It follows the {organisation}'s letterhead again.")}>{t("Use the {organisation}'s letterhead")}</ActionButton> : null}>
          {example ? <LetterheadForm key={JSON.stringify([of, own])} labels={ctx.labels} locationId={loc?.id ?? null} value={letterheadFor(rows, loc?.id ?? null)} head={headOf(org, example)} canEdit={canEdit}
            sample={{ provider: "Arjun Menon", counter: "Desk 1" }} /> : <SettingsCard><EmptyNote>{t("No {location_plural} yet.")}</EmptyNote></SettingsCard>}
        </SettingsPage>
      </div>
    );
  }

  const words = q.trim().toLowerCase();
  const list = [
    { id: ORG, name: t("{Organisation} letterhead"), own: true, note: t("For every {location} without its own") },
    ...locations.map((l) => {
      const n = Object.keys(rows.find((r) => r.location_id === l.id)?.parts ?? {}).length;
      const own = rows.some((r) => r.location_id === l.id);
      return { id: l.id, name: l.name, own, note: own && n ? (n === 1 ? "1 part of its own" : `${n} parts of its own`) : t("The {organisation}'s") };
    }),
  ].filter((r) => (!words || r.name.toLowerCase().includes(words)) && (show !== "own" || r.own));
  return (
    <SettingsPage title={screen.name} description={t(screen.description)} scope="Every change is audited">
      <SettingsCard flush>
        <ListSearch path={PATH} q={q} show={show === "own" ? "own" : ""} label={t("Search {location_plural}")} options={[{ id: "", label: "All" }, { id: "own", label: "With its own" }]} />
        <DataTable testId="letterheads" head={["For", "Letterhead", ""]} rows={list} keyOf={(r) => r.id} empty="Nothing found." row={(r) => (
          <>
            <Td><Primary>{r.name}</Primary></Td>
            <Td className="text-ink-2">{r.note}</Td>
            <Td><RowActions><Link href={`${PATH}?of=${r.id}`} className="qd-btn qd-btn--ghost qd-btn--sm">{mayEdit && (r.id !== ORG || mayAll) ? "Edit" : "View"}</Link></RowActions></Td>
          </>
        )} />
      </SettingsCard>
    </SettingsPage>
  );
}
