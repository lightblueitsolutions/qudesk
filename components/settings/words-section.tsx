import Link from "next/link";
import type { ShellContext } from "@/lib/context/types";
import { GENERIC_PACK, LABEL_KEYS } from "@/lib/labels/generic-pack";
import { createT } from "@/lib/labels/format";
import { labelOverrides } from "@/lib/server/queries";
import { Panel } from "@/components/ui/panel";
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
    <Panel
      title="Words"
      meta={loc ? t("{Location}: {name} · overrides the {organisation}'s words here only", { name: loc.name }) : `${ctx.organisation.name} · every screen uses these words`}
      actions={
        <div className="qd-seg flex" role="tablist">
          <Link href="?scope=organisation" className={`qd-btn qd-btn--sm ${scope === "organisation" ? "qd-btn--secondary" : "qd-btn--ghost"}`}>{t.word("organisation")}</Link>
          {ctx.currentLocation ? <Link href="?scope=location" className={`qd-btn qd-btn--sm ${scope === "location" ? "qd-btn--secondary" : "qd-btn--ghost"}`}>{t("This {location}")}</Link> : null}
        </div>
      }
      bodyClassName=""
    >
      <form className="flex gap-2 border-b border-line p-3" role="search">
        <input type="hidden" name="scope" value={scope} />
        <input name="q" defaultValue={q} placeholder="Filter keys" className="qd-input max-w-80" aria-label="Filter keys" />
      </form>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-table">
          <thead>
            <tr className="border-b border-line text-left text-caption text-ink-3">
              <th className="h-9 px-3 font-semibold">Key</th>
              <th className="h-9 px-3 font-semibold">Generic value</th>
              <th className="h-9 px-3 font-semibold">Your value (singular, plural)</th>
              <th className="h-9 px-3 font-semibold">Source</th>
              <th className="h-9 px-3" />
            </tr>
          </thead>
          <tbody>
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
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
