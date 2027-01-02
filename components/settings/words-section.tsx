import { Search } from "lucide-react";
import Link from "next/link";
import type { ShellContext } from "@/lib/context/types";
import { GENERIC_PACK, LABEL_KEYS } from "@/lib/labels/generic-pack";
import { createT } from "@/lib/labels/format";
import { labelOverrides } from "@/lib/admin/data";
import { Table } from "@/components/ui/panel";
import { SettingsCard, SettingsPage } from "./layout";
import { WordRow } from "./word-row";

/**
 * Settings, Words (02 §5.2, ux-spec §10.15). Organisation scope sets the organisation's
 * words; location scope overrides them for the selected location only.
 */
export async function WordsSection({ ctx, scope, q }: { ctx: ShellContext; scope: "organisation" | "location"; q: string }) {
  const t = createT(ctx.labels);
  const loc = scope === "location" ? ctx.currentLocation : null;
  const all = await labelOverrides();
  const org = new Map(all.filter((l) => l.location_id === null).map((l) => [l.key, l]));
  const here = new Map(all.filter((l) => loc && l.location_id === loc.id).map((l) => [l.key, l]));
  // The location word is set on the organisation form (07 §3.1), so it is not repeated here.
  const keys = LABEL_KEYS.filter((k) => k !== "location").filter((k) => !q || k.includes(q.toLowerCase()) || GENERIC_PACK[k].singular.toLowerCase().includes(q.toLowerCase()));

  return (
    <SettingsPage
      title="Terminology Master"
      description="Rename the words every screen, TV, print and message uses, so QuDesk speaks your language. Changes save when you leave the field."
      scope={loc ? t("{Location}: {name} · overrides the {organisation}'s words here only", { name: loc.name }) : "Every screen uses these words"}
    >
      <div className="flex flex-wrap items-center gap-2">
        <form className="qd-find min-w-60 flex-1 tablet:max-w-80" role="search">
          <input type="hidden" name="scope" value={scope} />
          <Search size={16} aria-hidden />
          <input name="q" defaultValue={q} placeholder="Filter words" className="qd-input" aria-label="Filter words" />
        </form>
        <div className="qd-seg" role="tablist" aria-label="Which words">
          <Link href="?scope=organisation" role="tab" aria-selected={scope === "organisation"}>{t.word("organisation")}</Link>
          {ctx.currentLocation ? <Link href="?scope=location" role="tab" aria-selected={scope === "location"}>{t("This {location}")}</Link> : null}
        </div>
      </div>
      <SettingsCard flush>
        <Table head={["Word", "Your word (one, many)", "Source", ""]}>
            {keys.map((k) => {
              const generic = GENERIC_PACK[k];
              const own = loc ? here.get(k) : org.get(k);
              const inherited = loc ? org.get(k) : undefined;
              const current = own ?? inherited ?? generic;
              const source = own ? "Override" : inherited ? "Inherited" : "Pack";
              return (
                <WordRow
                  key={`${scope}-${k}-${own?.singular ?? ""}-${own?.plural ?? ""}`}
                  k={k}
                  generic={{ singular: generic.singular, plural: generic.plural }}
                  current={{ singular: current.singular, plural: current.plural }}
                  source={source}
                  locationId={loc?.id ?? null}
                />
              );
            })}
        </Table>
      </SettingsCard>
    </SettingsPage>
  );
}
