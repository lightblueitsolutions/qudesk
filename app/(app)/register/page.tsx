import type { Metadata } from "next";
import { RegisterTable } from "@/components/booking/register-client";
import { Forbidden } from "@/components/shell/forbidden";
import { PageFrame } from "@/components/shell/page-frame";
import { Panel } from "@/components/ui/panel";
import { getShellContext } from "@/lib/context/shell";
import { createT } from "@/lib/labels/format";
import { registerSearch } from "@/lib/server/booking-queries";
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
  const rows = await registerSearch(q);
  return (
    <PageFrame ctx={ctx} crumb="" title={t("{Person_plural}")}>
      <Panel bodyClassName="flex flex-wrap items-center gap-3 p-4">
        <form action="/register" className="flex flex-1 items-center gap-2">
          <input name="q" defaultValue={q} placeholder="Mobile or name" className="qd-input max-w-90 flex-1" aria-label="Search" />
          <button type="submit" className="qd-btn qd-btn--secondary">Search</button>
        </form>
        <span className="text-caption text-ink-3">{t("Register shared by all {location_plural} · name and mobile only")}</span>
      </Panel>
      <Panel className="flex-1" bodyClassName="">
        <RegisterTable labels={ctx.labels} rows={rows} canManage={can("contacts.manage")} />
      </Panel>
    </PageFrame>
  );
}
