import { redirect } from "next/navigation";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { toAllowedPage } from "@/lib/nav/allowed";
import { canSee, settingsSections } from "@/lib/nav/settings";

export default async function SettingsIndex() {
  const ctx = await getShellContext();
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const first = settingsSections(createT(ctx.labels)).find((s) => canSee(s, can));
  if (!first) toAllowedPage(ctx);
  redirect(`/settings/${first.id}`);
}
