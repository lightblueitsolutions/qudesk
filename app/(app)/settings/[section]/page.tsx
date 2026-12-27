import { notFound, redirect } from "next/navigation";
import { RulesSection } from "@/components/settings/rules-section";
import { openScreen, settingsMetadata } from "@/components/settings/screen-page";
import { getShellContext } from "@/lib/context/shell";
import { MOVED_SECTIONS } from "@/lib/nav/settings";
import { SHIFTS_MOVED_TO, headOf, screenById } from "@/lib/settings/screens";

export const generateMetadata = settingsMetadata;

/** The screens that are a list of rules, and the old addresses. Every other screen has a folder of its own beside this one (D-0474). */
export default async function RuleScreenPage({ params, searchParams }: PageProps<"/settings/[section]">) {
  const { section } = await params;
  // Moved sections keep their old links (D-0109, D-0130, D-0155); the old {location} page opens the current one.
  if (section === "shifts") redirect(SHIFTS_MOVED_TO);
  const to = MOVED_SECTIONS[section];
  if (to) {
    const ctx = await getShellContext();
    redirect(to === "locations" && ctx.currentLocation ? `/settings/locations?id=${ctx.currentLocation.id}` : `/settings/${to}`);
  }
  const screen = screenById(section);
  if (!screen || headOf(screen) !== "rule") notFound();
  return openScreen(section, searchParams, ({ ctx, q }) =>
    <RulesSection ctx={ctx} screen={screen} scope={q("scope") === "organisation" || !ctx.currentLocation ? "organisation" : "location"} />);
}
