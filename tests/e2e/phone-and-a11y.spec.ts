import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { asDemo, query, signIn, trustThisBrowser, withSecondLocation } from "./helpers";

/**
 * v6.1 §9 (D-0203). Main screens fit 768 px; provider, touchpoint and monitoring screens work from 360 px wide
 * and since the new look (D-0490) every other page does too; the menu opens as a drawer
 * on a phone, and every checked page passes the automatic accessibility rules (WCAG 2.1 A
 * and AA, serious and critical findings).
 */

async function counterOf(type: "service" | "touchpoint" | "front_desk" | "pipeline"): Promise<string> {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    const r = await c.query<{ id: string }>(
      `select c.id from public.counters c join public.entities e on e.id = c.entity_id
        where e.slug = 'demo' and c.type = $1 and c.deleted_at is null order by c.number limit 1`, [type]);
    if (!r.rows[0]) throw new Error(`demo has no ${type} counter`);
    return r.rows[0].id;
  } finally {
    await c.end();
  }
}

/** Sideways scrolling, if the page, or the part of it under the top bar, is wider than its place. Findings are gathered so one run lists them all. */
async function widthProblems(page: Page, name: string): Promise<string[]> {
  const over = await page.evaluate(() => {
    const work = document.getElementById("workspace");
    return Math.max(document.documentElement.scrollWidth - window.innerWidth, work ? work.scrollWidth - work.clientWidth : 0);
  });
  return over <= 1 ? [] : [`${name}: ${over}px too wide`];
}

async function axeProblems(page: Page, name: string): Promise<string[]> {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  return result.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${name}: ${v.id} (${v.impact}) on ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`);
}

test("sign-in page passes the accessibility rules at desktop and phone width", async ({ page }) => {
  await page.goto("/sign-in");
  const problems = await axeProblems(page, "/sign-in");
  await page.setViewportSize({ width: 360, height: 740 });
  problems.push(...(await widthProblems(page, "/sign-in (360)")), ...(await axeProblems(page, "/sign-in (360)")));
  expect(problems).toEqual([]);
});

test("provider, touchpoint and monitoring screens work at 360 px with the phone menu", async ({ page }) => {
  test.setTimeout(120_000);
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, "demo", email);
  // Something the live log offers to correct, so that its last column is there too.
  const [v] = await query<{ id: string; headcount: number }>(`select v.id, v.headcount from public.visits v join public.entities e on e.id = v.entity_id and e.slug = 'demo'
    where v.status = 'open' and v.business_date = private.business_date(v.location_id) limit 1`);
  await asDemo("demo-manager", `select public.set_headcount(gen_random_uuid(), $1, $2) r`, [v!.id, v!.headcount + 1]);

  const screens = [
    `/w/${await counterOf("service")}`,
    `/w/${await counterOf("touchpoint")}`,
    "/today",
    "/all",
    "/live",
    "/reports",
  ];
  const problems: string[] = [];
  const look = async (href: string) => {
    await page.goto(href);
    if (href === "/reports") await page.waitForURL(/\/reports\/[a-z_]+/);
    if (href === "/all") await expect(page).toHaveURL(/\/all$/);
    await expect(page.locator("main")).toBeVisible();
    if (href === "/live") await expect(page.getByRole("button", { name: /^Correct: / }).first()).toBeAttached();
    await page.waitForLoadState("load").catch(() => {});
    problems.push(...(await widthProblems(page, `${href} (360)`)), ...(await axeProblems(page, `${href} (360)`)));
  };
  for (const href of screens) await (href === "/all" ? withSecondLocation(() => look(href)) : look(href));
  expect(problems).toEqual([]);

  // The menu is hidden behind the top-bar button; it opens over the page and closes with Esc.
  const nav = page.getByRole("navigation", { name: "Main menu" });
  await expect(nav).not.toBeInViewport();
  await page.getByTestId("menu-button").click();
  await expect(nav).toBeInViewport();
  await expect(page.getByTestId("menu-scrim")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(nav).not.toBeInViewport();
  await page.getByTestId("menu-button").click();
  await page.getByTestId("menu-scrim").click({ position: { x: 340, y: 400 } });
  await expect(nav).not.toBeInViewport();

  // The profile menu in the top bar shows the name and role and keeps Sign out one tap away (§9.2).
  await page.getByTestId("profile-menu").locator("summary").click();
  await expect(page.getByTestId("profile-menu-name")).toBeInViewport();
  await expect(page.getByTestId("profile-menu-role")).not.toBeEmpty();
  await expect(page.getByTestId("header-sign-out")).toBeInViewport();
});

test("desktop pages pass the accessibility rules", async ({ page }) => {
  test.setTimeout(120_000);
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  const problems: string[] = [];
  for (const href of ["/today", "/live", "/bookings", "/profile", "/shifts", "/settings/roles", "/settings/organisation", "/settings/holidays", "/settings/reasons", "/settings/letterhead", "/reports/mix", "/reports/heatmap", "/all",
    `/w/${await counterOf("service")}`, `/w/${await counterOf("front_desk")}`, `/w/${await counterOf("touchpoint")}`, `/w/${await counterOf("pipeline")}`]) {
    await page.goto(href);
    await expect(page.locator("main")).toBeVisible();
    await page.waitForLoadState("load").catch(() => {});
    problems.push(...(await axeProblems(page, href)));
  }
  expect(problems).toEqual([]);
  // On a desktop the menu is always shown and there is no menu button.
  await expect(page.getByRole("navigation", { name: "Main menu" })).toBeInViewport();
  await expect(page.getByTestId("menu-button")).toBeHidden();
});

test("main screens fit a 768 px tablet with no sideways scroll", async ({ page }) => {
  test.setTimeout(120_000);
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await page.setViewportSize({ width: 768, height: 1024 });
  await signIn(page, "demo", email);
  const problems: string[] = [];
  for (const href of [`/w/${await counterOf("service")}`, `/w/${await counterOf("touchpoint")}`, "/today", "/all", "/live", "/bookings", "/reports"]) {
    const look = async () => {
      await page.goto(href);
      if (href === "/reports") await page.waitForURL(/\/reports\/[a-z_]+/);
      if (href === "/all") await expect(page).toHaveURL(/\/all$/);
      await expect(page.locator("main")).toBeVisible();
      await page.waitForLoadState("load").catch(() => {});
      problems.push(...(await widthProblems(page, `${href} (768)`)));
    };
    await (href === "/all" ? withSecondLocation(look) : look());
  }
  expect(problems).toEqual([]);
});

test("every other page fits a 360 px phone too, and so does every settings page (D-0490)", async ({ page }) => {
  test.setTimeout(150_000);
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, "demo", email);
  await page.goto("/settings");
  await page.waitForURL(/\/settings\/[a-z-]+/);
  const settings = await page.locator('a[href^="/settings/"]').evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!.split("?")[0]!))]);
  expect(settings.length).toBeGreaterThan(20);
  const [hall] = await query<{ id: string }>("select h.id from public.halls h join public.entities e on e.id = h.entity_id and e.slug = 'demo' where h.deleted_at is null limit 1");
  const problems: string[] = [];
  for (const href of [`/w/${await counterOf("front_desk")}`, `/w/${await counterOf("pipeline")}`, `/w/hall/${hall!.id}`, "/bookings", "/bookings/list", "/shifts", "/shifts?view=day", "/shifts?view=list", "/register", "/notifications", "/profile", "/displays/preview", "/reports/heatmap", "/reports/mix", ...settings]) {
    await page.goto(href);
    await expect(page.locator("main")).toBeVisible();
    await page.waitForLoadState("load").catch(() => {});
    problems.push(...(await widthProblems(page, `${href} (360)`)));
  }
  expect(problems).toEqual([]);
});
