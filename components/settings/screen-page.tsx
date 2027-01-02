import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { PageFrame } from "@/components/shell/page-frame";
import { getShellContext } from "@/lib/context/shell";
import { placeSuffix, type ShellContext } from "@/lib/context/types";
import { createT } from "@/lib/labels/format";
import { toAllowedPage } from "@/lib/nav/allowed";
import { canSee, settingsSections } from "@/lib/nav/settings";
import { SettingsSubNav } from "./sub-nav";

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a settings screen gets: who is asking, and the words after "?" in the address, cut to a safe length. */
export interface ScreenInput {
  ctx: ShellContext;
  can: (permission: string) => boolean;
  /** One value from the address, at most `max` characters; "" when absent. */
  q: (name: string, max?: number) => string;
  list: (name: string) => string[];
  uuid: (name: string) => string | undefined;
  page: number;
  sp: Search;
}

export async function settingsMetadata(): Promise<Metadata> {
  return { title: `Settings${placeSuffix(await getShellContext())}` };
}

/** One screen of Settings (template E; v6 §8, D-0155): checks that the person may see it, then the grouped menu on the left and the screen on the right. */
export async function openScreen(section: string, search: Promise<Search>, body: (i: ScreenInput) => ReactNode) {
  const [sp, ctx] = await Promise.all([search, getShellContext()]);
  const can = (p: string) => ctx.user.isSuperAdmin || ctx.permissions.has(p);
  const all = settingsSections(createT(ctx.labels));
  const visible = all.filter((s) => canSee(s, can));
  const current = all.find((s) => s.id === section);
  if (!current) notFound();
  // v8.1 §8.4: a screen without View is not shown; a link to one opens the first screen the person can see.
  if (!canSee(current, can)) { if (visible[0]) redirect(`/settings/${visible[0].id}`); toAllowedPage(ctx); }
  const input: ScreenInput = {
    ctx, can, sp, page: Math.max(1, Number(one(sp.page)) || 1),
    q: (name, max = 40) => one(sp[name]).slice(0, max),
    list: (name) => { const v = sp[name]; return (Array.isArray(v) ? v : v ? [v] : []).map((x) => x.slice(0, 40)); },
    uuid: (name) => { const v = one(sp[name]); return UUID.test(v) ? v : undefined; },
  };
  return (
    <PageFrame ctx={ctx} crumb={current.organisationLevel || !ctx.currentLocation ? "Settings" : `Settings · ${ctx.currentLocation.shortName}`} title={current.label}>
      <div className="grid grid-cols-1 gap-4 desktop:grid-cols-[var(--subnav)_minmax(0,1fr)] desktop:gap-6">
        <SettingsSubNav sections={visible} active={section} />
        <div className="min-w-0">{body(input)}</div>
      </div>
    </PageFrame>
  );
}

/** A screen with a folder of its own, so its page sends the browser only its own code (D-0474). */
export const settingsPage = (section: string, body: (i: ScreenInput) => ReactNode) =>
  function SettingsScreenPage({ searchParams }: { searchParams: Promise<Search> }) { return openScreen(section, searchParams, body); };
