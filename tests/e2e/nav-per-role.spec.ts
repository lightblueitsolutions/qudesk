import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

/**
 * v6.1 §18.1 (D-0207): for each default role, a user signs in and opens every entry in their
 * own menu: sidebar links, workspaces, and the settings and report sections they can see.
 * A 404 or a server error anywhere fails the build. The Super Admin is covered by
 * every-nav-link.spec.ts.
 */
const ROLES = [
  { template: "front_desk", username: "demo-desk" },
  { template: "front_desk_queue", username: "demo-reception" },
  { template: "provider", username: "demo-arjun" },
  { template: "touchpoint", username: "demo-docs" },
  { template: "pipeline_entry", username: "demo-issue" },
  { template: "pipeline_stage", username: "demo-prep" },
  { template: "branch_manager", username: "demo-manager" },
  { template: "viewer", username: "demo-analyst" },
];

async function hrefs(page: Page, sel: string): Promise<string[]> {
  const all = await page.locator(sel).evaluateAll((as) => as.map((a) => (a.getAttribute("href") ?? "").split("?")[0]!));
  return [...new Set(all)].filter((h) => h.startsWith("/"));
}

for (const role of ROLES) {
  test(`${role.template}: every menu entry opens`, async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page, role.username, `${role.username}@example.invalid`);
    // "/" opens the person's own start page. Another page would lead there a moment later (D-0470), under the test's hands.
    await page.goto("/");
    await expect(page.getByRole("navigation", { name: "Main menu" })).toBeAttached();
    const links = await hrefs(page, 'nav[aria-label="Main menu"] a[href]');
    expect(links.length, `${role.username} has a menu`).toBeGreaterThan(0);

    // Sub-menus only for the sections this role has.
    const more: string[] = [];
    if (links.some((h) => h.startsWith("/settings"))) {
      // /settings redirects to its first section; the sub-menu is there.
      await page.goto("/settings");
      await page.waitForURL(/\/settings\/[a-z-]+/);
      await page.locator('a[href^="/settings/"]').first().waitFor();
      more.push(...(await hrefs(page, 'a[href^="/settings/"]')));
    }
    if (links.some((h) => h.startsWith("/reports"))) {
      // One link for each family of reports; the reports this person may see are the tabs of its pages (D-0490).
      await page.goto("/reports");
      await page.waitForURL(/\/reports\/[a-z_]+/);
      for (const family of links.filter((h) => h.startsWith("/reports/"))) {
        await page.goto(family);
        await page.locator('main a[href^="/reports/"]').first().waitFor();
        more.push(...(await hrefs(page, 'main a[href^="/reports/"]')));
      }
    }

    const broken: string[] = [];
    for (const href of [...new Set([...links, ...more])]) {
      const res = await page.goto(href, { waitUntil: "domcontentloaded" }).catch(() => page.goto(href, { waitUntil: "domcontentloaded" }));
      await page.waitForLoadState("load").catch(() => {});
      const status = res?.status() ?? 0;
      const notFound = status === 404 || (await page.getByTestId("not-found").count()) > 0;
      const failed = status >= 500 || (await page.getByText(/^(This page couldn.t load|Something went wrong|QuDesk cannot be reached)/).count()) > 0;
      if (notFound || failed) broken.push(`${href} (${status})`);
    }
    expect(broken).toEqual([]);
  });
}
