import Link from "next/link";
import { Copy, GitCompareArrows, Globe, Lock, MapPin, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import type { ShellContext } from "@/lib/context/types";
import { createT, formatText, type T } from "@/lib/labels/format";
import { PERMISSIONS } from "@/lib/permissions/catalogue";
import { PERMISSION_GROUPS, PERMISSION_HELP, SENSITIVE, summarise, type LocationScope } from "@/lib/permissions/groups";
import { REPORT_GROUPS, expandReports, reportTitle } from "@/lib/permissions/reports";
import { ROLE_TEMPLATES } from "@/lib/permissions/templates";
import { catalogueAddedAt, listRoles, rolePermissions, seesAllLocations, usersByRole, type RoleRow, roleTwoFactorSetup } from "@/lib/admin/data";
import { Badge, Table, Td } from "@/components/ui/panel";
import { EmptyNote, Primary, RowActions, SettingsCard, SettingsPage } from "./layout";
import { PeopleTabs } from "./people-tabs";
import { RoleEditor } from "./heavy-forms";
import type { EditorGroup, EditorReportGroup, EditorRole } from "./role-editor";
import { RoleTwoFactor, SuperAdminTwoFactor } from "./role-two-factor";
import { RoleAiAssistant } from "./role-ai-assistant";
import { InactiveMasters } from "./inactive-masters";

const ALL_KEYS = PERMISSIONS.map((p) => p.key);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Settings, Roles (ux-spec §10.15, D-0109). Three views on one address:
 *   the list (roles, templates to start from, pick roles to compare),
 *   ?role=<id> or ?role=new[&template=<key>|&from=<id>]  the role editor,
 *   ?compare=<id>&compare=<id>  roles side by side.
 */
export async function RolesSection({ ctx, view }: {
  ctx: ShellContext;
  view: { role?: string; template?: string; from?: string; compare: string[]; diff: boolean; remove?: boolean };
}) {
  const t = createT(ctx.labels);
  const can = (k: string) => ctx.user.isSuperAdmin || ctx.permissions.has(k);
  const [roles, perms, people, allScope, addedAt] = await Promise.all([listRoles(), rolePermissions(), usersByRole(), seesAllLocations(ctx.user.id), catalogueAddedAt()]);
  /** As stored: the editor keeps reports.all as one switch. */
  const rawKeysOf = (r: RoleRow) => (r.tier === 1 ? ALL_KEYS : perms.get(r.id) ?? []);
  /** What the role can actually do, with reports.all expanded (lists and comparison). */
  const keysOf = (r: RoleRow) => [...expandReports(rawKeysOf(r))];
  const newKeysOf = (r: RoleRow) => r.tier === 1 ? [] : [...addedAt].filter(([, at]) => at > r.permissions_saved_at).map(([k]) => k);
  const name = (n: string) => formatText(n, ctx.labels);

  if (view.role) {
    const existing = roles.find((r) => r.id === view.role);
    const from = view.from && UUID.test(view.from) ? roles.find((r) => r.id === view.from) : undefined;
    const template = ROLE_TEMPLATES.find((x) => x.key === view.template);
    if (view.role !== "new" && !existing) return <EmptyNote action={<Link className="qd-btn qd-btn--secondary" href="/settings/roles">All roles</Link>}>That role no longer exists.</EmptyNote>;
    const role: EditorRole = existing
      ? { id: existing.id, name: name(existing.name), rawName: existing.name, description: name(existing.description), rawDescription: existing.description,
          tier: existing.tier, scope: existing.location_scope, templateKey: existing.template_key, permissions: rawKeysOf(existing), newKeys: newKeysOf(existing) }
      : from
        ? { id: null, name: `${name(from.name)} (copy)`.slice(0, 60), rawName: "", description: name(from.description), rawDescription: "", tier: 2,
            scope: from.tier === 1 ? "all" : from.location_scope, templateKey: from.template_key, permissions: from.tier === 1 ? ALL_KEYS : rawKeysOf(from), newKeys: [] }
        : template
          ? { id: null, name: name(template.name), rawName: "", description: name(template.description), rawDescription: "", tier: 2, scope: "assigned", templateKey: template.key, permissions: [...template.permissions], newKeys: [] }
          : { id: null, name: "", rawName: "", description: "", rawDescription: "", tier: 2, scope: "assigned", templateKey: null, permissions: [], newKeys: [] };
    const setup = existing && existing.tier !== 1 && can("users.view") ? await roleTwoFactorSetup(existing.id) : null;
    const basedOn = existing
      ? existing.tier === 1 ? null : existing.template_key ? `Started from the template "${name(ROLE_TEMPLATES.find((x) => x.key === existing.template_key)?.name ?? existing.template_key)}"` : "Custom role"
      : from ? `Copy of ${name(from.name)}` : template ? `From the template "${name(template.name)}"` : "New role from scratch";
    return (
      <SettingsPage
        title={existing ? name(existing.name) : "New role"}
        description={t("Pick what this role may see and do. Every {user} on the role gets the change on their next page.")}
        scope="Every change is audited"
      >
        <RoleEditor
          role={role} groups={editorGroups(t, ctx)} reportGroups={editorReportGroups(t)} labels={ctx.labels}
          canEdit={can("roles.manage")} canDelete={can("roles.delete")} askDelete={!!existing && !!view.remove} canAllScope={allScope}
          people={existing ? people.get(existing.id) ?? [] : []} basedOn={basedOn}
        />
        {existing?.tier === 1 ? <SuperAdminTwoFactor /> : existing ? (
          <RoleTwoFactor
            roleId={existing.id} usersWord={t("{user_plural}")} canEdit={can("roles.manage")} setup={setup}
            value={{ mode: existing.two_factor, methods: existing.two_factor_methods, rememberDays: existing.two_factor_remember_days,
              selfOff: existing.two_factor_self_off }}
          />
        ) : null}
        {existing ? (
          <RoleAiAssistant roleId={existing.id} on={existing.ai_assistant} usersWord={t("{user_plural}")} offText={t("Switched off for your {organisation}.")}
            canEdit={existing.tier === 1 ? ctx.user.isSuperAdmin : can("roles.manage")} />
        ) : null}
      </SettingsPage>
    );
  }

  if (view.compare.length >= 2) return <RoleCompare t={t} ctx={ctx} roles={view.compare.map((id) => roles.find((r) => r.id === id)).filter((r): r is RoleRow => !!r).slice(0, 4)} keysOf={keysOf} diff={view.diff} />;

  return (
    <SettingsPage
      title="Role Master"
      description={t("What each kind of {user} may see and do, and where. Every {user} holds one role; their {location_plural} and {counter_plural} are set on their profile in {User_plural}.")}
      scope="Every change is audited"
      actions={can("roles.manage") ? <Link href="/settings/roles?role=new" className="qd-btn qd-btn--primary"><Plus size={16} aria-hidden /> New role</Link> : null}
    >
      {can("users.view") ? <PeopleTabs active="roles" usersLabel={t("{User_plural}")} showSessions={ctx.user.isSuperAdmin} /> : null}
      <form method="get" action="/settings/roles">
        <SettingsCard
          flush
          title="Roles"
          description="Tick two to four roles to see them side by side."
          actions={<button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm"><GitCompareArrows size={16} aria-hidden /> Compare</button>}
        >
          <Table head={["", "Role", "Permissions", t("Active {user_plural}"), ""]}>
            {roles.map((r) => {
              const keys = keysOf(r);
              const sens = keys.filter((k) => SENSITIVE.has(k)).length;
              const scope: LocationScope = r.tier === 1 ? "all" : r.location_scope;
              const count = people.get(r.id)?.length ?? 0;
              const label = name(r.name);
              return (
                <tr key={r.id}>
                  <Td><input type="checkbox" name="compare" value={r.id} className="qd-tick" aria-label={`Compare ${label}`} /></Td>
                  <Td className="min-w-56">
                    <Primary sub={r.description ? name(r.description) : undefined}>
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <Link href={`/settings/roles?role=${r.id}`} className="hover:underline">{label}</Link>
                        {r.tier === 1 ? <Badge tone="info"><Lock size={11} aria-hidden className="mr-1" />Everything</Badge> : r.template_key ? <Badge tone="info">Template</Badge> : <Badge>Custom</Badge>}
                      </span>
                    </Primary>
                  </Td>
                  <Td>
                    <span className="flex flex-col gap-0.5">
                      <span className="figures font-semibold text-ink">{keys.length} <span className="font-normal text-ink-3">of {ALL_KEYS.length}</span></span>
                      <span className="flex items-center gap-1 text-caption text-ink-3">
                        {scope === "all" ? <Globe size={11} aria-hidden /> : <MapPin size={11} aria-hidden />}
                        {scope === "all" ? t("Every {location}") : t("Own {location_plural}")}
                        {sens ? <span className="text-warn">· {sens} sensitive</span> : null}
                      </span>
                    </span>
                  </Td>
                  <Td mono>{count}</Td>
                  <Td><RowActions>
                    {can("roles.manage") ? <Link href={`/settings/roles?role=new&from=${r.id}`} className="qd-btn qd-btn--ghost qd-btn--sm" style={{ padding: 0, width: 32 }} title="Copy" aria-label={`Copy ${label}`}><Copy size={15} aria-hidden /></Link> : null}
                    <Link href={`/settings/roles?role=${r.id}`} className="qd-btn qd-btn--ghost qd-btn--sm" style={{ padding: 0, width: 32 }}
                      title={can("roles.manage") && r.tier !== 1 ? "Edit" : "View"} aria-label={`${can("roles.manage") && r.tier !== 1 ? "Edit" : "View"} ${label}`}><Pencil size={15} aria-hidden /></Link>
                    {can("roles.delete") && r.tier !== 1 ? (
                      count ? (
                        <span className="qd-btn qd-btn--ghost qd-btn--sm cursor-not-allowed opacity-40" style={{ padding: 0, width: 32 }} title={t("Move its {user_plural} to another role first")} aria-label={`${label}: ${t("move its {user_plural} to another role first")}`}><Trash2 size={15} aria-hidden /></span>
                      ) : (
                        <Link href={`/settings/roles?role=${r.id}&remove=1`} className="qd-btn qd-btn--ghost qd-btn--sm text-bad" style={{ padding: 0, width: 32 }} title="Mark inactive" aria-label={`Mark ${label} inactive`}><Trash2 size={15} aria-hidden /></Link>
                      )
                    ) : null}
                  </RowActions></Td>
                </tr>
              );
            })}
          </Table>
        </SettingsCard>
      </form>
      {can("roles.view") ? <InactiveMasters ctx={ctx} kind="role" card /> : null}

      {can("roles.manage") ? (
        <SettingsCard title="Start from a template" description="Ready-made roles for the usual jobs. Each opens as a new role you can rename and adjust.">
          <ul className="grid grid-cols-1 gap-3 tablet:grid-cols-2 desktop:grid-cols-3">
            {ROLE_TEMPLATES.map((x) => {
              const s = summarise(x.permissions).filter((g) => g.held);
              return (
                <li key={x.key}>
                  <Link href={`/settings/roles?role=new&template=${x.key}`} className="group flex h-full flex-col gap-2 rounded-panel border border-line p-4 hover:border-brand hover:bg-hover">
                    <span className="flex items-center gap-2">
                      <Sparkles size={16} aria-hidden className="text-brand" />
                      <span className="min-w-0 flex-1 text-table font-semibold text-ink">{name(x.name)}</span>
                      <span className="figures text-caption text-ink-3">{x.permissions.length}</span>
                    </span>
                    <span className="text-caption text-ink-3">{name(x.description)}</span>
                    <span className="mt-auto flex flex-wrap gap-1 pt-1">
                      {s.map((g) => <span key={g.group} className="inline-flex h-5 items-center rounded-full bg-sunken px-2 text-caption text-ink-2">{t(g.title)}</span>)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </SettingsCard>
      ) : null}
    </SettingsPage>
  );
}

/** The permission groups with the tenant's words, marking what the editor may hand out. */
function editorGroups(t: T, ctx: ShellContext): EditorGroup[] {
  const desc = new Map(PERMISSIONS.map((p) => [p.key, p.description]));
  return PERMISSION_GROUPS.map((g) => ({
    id: g.id, title: t(g.title), summary: t(g.summary), icon: g.icon,
    items: g.keys.map((k) => ({
      key: k, label: t(desc.get(k) ?? k), help: t(PERMISSION_HELP[k] ?? ""), sensitive: SENSITIVE.has(k),
      grantable: ctx.user.isSuperAdmin || ctx.permissions.has(k),
    })),
  }));
}

/** Report groups with the tenant's words. */
function editorReportGroups(t: T): EditorReportGroup[] {
  return REPORT_GROUPS.map((g) => ({ id: g.id, title: t(g.title), reports: g.reports.map((id) => ({ id, title: t(reportTitle(id)) })) }));
}

/** Roles side by side: one column per role, one row per permission, differences marked. */
function RoleCompare({ t, ctx, roles, keysOf, diff }: { t: T; ctx: ShellContext; roles: RoleRow[]; keysOf: (r: RoleRow) => string[]; diff: boolean }) {
  const name = (n: string) => formatText(n, ctx.labels);
  const sets = roles.map((r) => new Set(keysOf(r)));
  const desc = new Map(PERMISSIONS.map((p) => [p.key, p.description]));
  const differs = (k: string) => sets.some((s) => s.has(k)) && !sets.every((s) => s.has(k));
  const ids = roles.map((r) => `compare=${r.id}`).join("&");
  const nDiff = ALL_KEYS.filter(differs).length;
  return (
    <SettingsPage
      title="Compare roles"
      description={`${nDiff} of ${ALL_KEYS.length} permissions differ between these roles.`}
      scope=""
      actions={<Link href="/settings/roles" className="qd-btn qd-btn--secondary">All roles</Link>}
    >
      <SettingsCard
        flush
        actions={
          <div className="qd-seg" role="group" aria-label="Show">
            <Link href={`/settings/roles?${ids}`} className={`inline-flex h-7.5 items-center rounded-control px-3 text-small font-semibold ${diff ? "text-ink-2" : "bg-surface text-ink shadow-menu"}`}>Everything</Link>
            <Link href={`/settings/roles?${ids}&diff=1`} className={`inline-flex h-7.5 items-center rounded-control px-3 text-small font-semibold ${diff ? "bg-surface text-ink shadow-menu" : "text-ink-2"}`}>Only differences</Link>
          </div>
        }
        title={`${roles.length} roles`}
      >
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-table">
            <thead>
              <tr className="border-b border-line bg-sunken text-left align-bottom">
                <th className="min-w-56 px-4 py-3 text-caption font-semibold text-ink-3">Permission</th>
                {roles.map((r, i) => (
                  <th key={r.id} className="min-w-36 px-3 py-3 text-center">
                    <Link href={`/settings/roles?role=${r.id}`} className="block text-table font-semibold text-ink hover:underline">{name(r.name)}</Link>
                    <span className="figures block text-caption font-normal text-ink-3">{sets[i]!.size}/{ALL_KEYS.length} · {r.tier === 1 || r.location_scope === "all" ? t("every {location}") : t("own {location_plural}")}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PERMISSION_GROUPS.map((g) => {
                const keys = g.keys.filter((k) => !diff || differs(k));
                if (!keys.length) return null;
                return [
                  <tr key={g.id} className="border-b border-line bg-sunken/60">
                    <th colSpan={roles.length + 1} className="px-4 py-2 text-left text-caption font-semibold uppercase tracking-wide text-ink-3">{t(g.title)}</th>
                  </tr>,
                  ...keys.map((k) => (
                    <tr key={k} className={`border-b border-line ${differs(k) ? "bg-warn-bg/40" : ""}`}>
                      <td className="px-4 py-2">
                        <span className="text-ink">{t(desc.get(k) ?? k)}</span>
                        {SENSITIVE.has(k) ? <span className="ml-2 text-caption font-semibold text-warn">Sensitive</span> : null}
                      </td>
                      {sets.map((s, i) => (
                        <td key={roles[i]!.id} className="px-3 py-2 text-center">
                          {s.has(k)
                            ? <span className="inline-flex size-6 items-center justify-center rounded-full bg-ok-bg text-ok" aria-label="Yes">✓</span>
                            : <span className="text-ink-3" aria-label="No">–</span>}
                        </td>
                      ))}
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
          {diff && nDiff === 0 ? <EmptyNote>These roles allow exactly the same things.</EmptyNote> : null}
        </div>
      </SettingsCard>
    </SettingsPage>
  );
}
