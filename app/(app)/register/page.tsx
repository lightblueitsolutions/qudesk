import type { Metadata } from "next";
import { RegisterTable } from "@/components/booking/register-client";
import { Forbidden } from "@/components/shell/forbidden";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { firstOf } from "@/lib/format/shown";
import { createT } from "@/lib/labels/format";
import { registerSearch } from "@/lib/booking/data";
import { placeSuffix } from "@/lib/context/types";

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getShellContext();
  return { title: `${createT(ctx.labels)("{Person_plural}")}${placeSuffix(ctx)}` };
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** The register (ux-spec 10.13): shared by every location, name and mobile only. */
export default async function RegisterPage({ searchParams }: PageProps<"/register">) {
  const ctx = await getShellContext();
  const t = createT(ctx.labels);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  if (!can("contacts.view")) return <PageFrame ctx={ctx} crumb="" title={t("{Person_plural}")}><Forbidden ctx={ctx} /></PageFrame>;
  const q = one((await searchParams).q).trim().slice(0, 60);
  const { rows, more } = firstOf(await registerSearch(q), 100);
  return (
    <PageFrame ctx={ctx} crumb="" title={t("{Person_plural}")}>
      <Panel bodyClassName="flex flex-wrap items-center gap-3 p-4">
        <form action="/register" className="flex flex-1 items-center gap-2">
          <input name="q" defaultValue={q} placeholder="Mobile or name" className="qd-input max-w-90 flex-1" aria-label="Search" />
          <button type="submit" className="qd-btn qd-btn--secondary">Search</button>
        </form>
        <span className="text-caption text-ink-3">{t("{Person_plural} of your {location_plural}. Type the full mobile number to find someone from another {location}.")}</span>
      </Panel>
      <Panel className="flex-1" bodyClassName="">
        <RegisterTable timeZone={ctx.clock.timeZone} labels={ctx.labels} rows={rows} canManage={can("contacts.manage")} query={q} />
        {more ? <p className="border-t border-line px-3.5 py-3 text-caption text-ink-3" role="status">Showing the first 100, the latest first. Type more of the name or mobile to find the others.</p> : null}
      </Panel>
    </PageFrame>
  );
}
