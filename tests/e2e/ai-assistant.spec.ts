import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn, trustThisBrowser } from "./helpers";

/**
 * AI assistant (MCP), one tick per role (D-0248). Role Master shows one AI item per role,
 * "AI assistant (MCP)", off for every role but Super Admin, and the role grid has no AI row.
 * On My profile, AI Assistant the user's own switch starts Off and the link to paste into an
 * AI app, with its numbered steps, shows only after they switch it On. There is no
 * organisation switch. Screenshots go to test-results/screens for the pull request.
 */
test("one AI item per role, and the link only after the user switches it on", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 900 });
  const email = "demo-owner@example.invalid";
  const device = await trustThisBrowser(email);
  await page.context().addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  await signIn(page, "demo", email);
  const shot = (name: string) => page.screenshot({ path: `test-results/screens/ai-${name}.png`, fullPage: true });

  const db = new Client({ connectionString: E2E.dbUrl });
  await db.connect();
  let roleId: string;
  try {
    roleId = (await db.query(
      `select r.id from public.roles r join public.users u on u.entity_id = r.entity_id
       where u.email = $1 and r.tier <> 1 and r.deleted_at is null order by r.name limit 1`, [email])).rows[0].id;
  } finally {
    await db.end();
  }

  // Role Master: one AI item, off by default; no AI row in the permission grid.
  await page.goto(`/settings/roles?role=${roleId}`);
  await expect(page.getByTestId("role-ai-assistant")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "AI assistant (MCP)" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /AI assistant \(MCP\)/ })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: /^AI Assistant: / })).toHaveCount(0);
  await shot("1-role-master");

  // No organisation switch on the AI Assistant settings screen.
  await page.goto("/settings/ai-assistant");
  await expect(page.getByTestId("ai-who-may-connect")).toBeVisible();
  await expect(page.getByTestId("ai-tenant-switch")).toHaveCount(0);

  // My profile, AI Assistant: Off by default, no link until switched on.
  await page.goto("/profile/ai-assistant");
  const mine = page.getByRole("checkbox", { name: /Use an AI assistant/ });
  await expect(mine).not.toBeChecked();
  await expect(page.getByTestId("ai-connect-link")).toHaveCount(0);
  await shot("2-profile-off");

  await mine.check();
  await expect(page.getByTestId("ai-connect-link")).toContainText("/connect-ai");
  await expect(page.getByTestId("ai-connect-steps")).toContainText("Add custom connector");
  await shot("3-profile-on");

  // Back Off: the link goes again.
  await page.getByRole("checkbox", { name: /Use an AI assistant/ }).uncheck();
  await expect(page.getByTestId("ai-connect-link")).toHaveCount(0);
});
