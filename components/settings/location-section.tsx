import type { ShellContext } from "@/lib/context/types";
import { createT, formatText } from "@/lib/labels/format";
import { SETTINGS } from "@/lib/settings/registry";
import { getOrganisation, listLocations, storedSettings } from "@/lib/server/queries";
import { Panel, Table, Td } from "@/components/ui/panel";
import { AddLocation } from "./add-location";
import { LocationForm } from "./location-form";
import { OrganisationForm } from "./organisation-form";
import { SettingRow } from "./setting-row";

// Regional values live on the organisation and location records (forms above), so the
// registry rows that describe them are not repeated as generic controls.
const COLUMN_BACKED = new Set(["location.time_zone", "location.country", "location.country_code", "clock.time_format", "clock.date_format"]);

/** Settings, {location} (ux-spec §10.15): organisation, this location, all locations, and the generated settings form. */
export async function LocationSection({ ctx }: { ctx: ShellContext }) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const [org, locations, stored] = await Promise.all([getOrganisation(), listLocations(), storedSettings()]);
  const loc = ctx.currentLocation ? locations.find((l) => l.id === ctx.currentLocation!.id) : undefined;
  const idLabel = t("{Location} ID");

  const forms = SETTINGS.filter((s) => !s.fixed && !COLUMN_BACKED.has(s.key) && (s.levels.includes("organisation") || s.levels.includes("location")));
  const groups = new Map<string, typeof forms>();
  for (const s of forms) groups.set(s.key.split(".")[0]!, [...(groups.get(s.key.split(".")[0]!) ?? []), s]);
  const valueOf = (key: string, level: string, scope: string | null) => stored.find((v) => v.key === key && v.level === level && (v.scope_id ?? null) === scope);

  return (
    <div className="flex flex-col gap-4">
      {org && can("settings.manage") ? (
        <Panel title={t.word("organisation")} meta={t("Identity and regional defaults for every {location}")}>
          <OrganisationForm labels={ctx.labels} org={org} formatLocked={locations.length > 0} canEdit={can("settings.manage")} />
        </Panel>
      ) : null}

      {loc ? (
        <Panel title={t("This {location}: {name}", { name: loc.name })} meta="Every change is audited">
          <LocationForm labels={ctx.labels} loc={loc} canDetails={can("locations.manage")} canRegional={can("settings.location_regional.manage")} idLabel={idLabel} />
        </Panel>
      ) : null}

      <Panel
        title={t("All {location_plural}")}
        meta={`${locations.length} · ${ctx.organisation.name}`}
        actions={ctx.user.isSuperAdmin ? <AddLocation labels={ctx.labels} label={t("Add {location}")} idLabel={idLabel} countryDefault={ctx.organisation.country} /> : null}
        bodyClassName=""
      >
        <Table head={[idLabel, "Name", "Time zone", "Day starts"]}>
          {locations.map((l) => (
            <tr key={l.id}>
              <Td mono>{l.location_code}</Td>
              <Td><span className="font-semibold">{l.name}</span></Td>
              <Td className="text-ink-2">{l.time_zone ?? `${org?.default_time_zone ?? ""} (organisation)`}</Td>
              <Td mono>{String(l.day_start_hour).padStart(2, "0")}:00</Td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title="Settings" meta={loc ? t("Values for {name}; {organisation} values apply where none is set", { name: loc.name }) : t("{Organisation} values")} bodyClassName="">
        {[...groups.entries()].map(([group, defs]) => (
          <div key={group}>
            <h3 className="border-b border-line bg-sunken px-4 py-2 text-caption font-semibold uppercase tracking-wide text-ink-3">{group.replace(/_/g, " ")}</h3>
            {defs.map((s) => {
              const level = loc && s.levels.includes("location") ? "location" : "organisation";
              if (level === "organisation" && !s.levels.includes("organisation")) return null;
              const scope = level === "location" ? loc!.id : null;
              const own = valueOf(s.key, level, scope);
              const orgVal = level === "location" ? valueOf(s.key, "organisation", null) : undefined;
              const value = own?.value ?? orgVal?.value ?? s.default;
              const source = own ? (level === "location" ? t("This {location}") : t.word("organisation")) : orgVal ? t.word("organisation") : "Default";
              return (
                <SettingRow
                  key={`${s.key}-${level}-${JSON.stringify(own?.value ?? null)}`}
                  settingKey={s.key}
                  title={formatText(s.title, ctx.labels)}
                  type={s.type}
                  level={level}
                  scopeId={scope}
                  value={value}
                  stored={!!own}
                  source={source}
                  canEdit={can(s.permission)}
                />
              );
            })}
          </div>
        ))}
      </Panel>
    </div>
  );
}
