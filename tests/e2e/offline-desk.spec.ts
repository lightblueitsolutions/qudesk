import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn } from "./helpers";

/**
 * Phase 10 check (08): with the network off, the desk issues 2 tokens from reserved
 * numbers and prints them; when the network returns, both appear in the right queue with
 * their real arrival times.
 */
test("offline check-in issues reserved numbers and replays them", async ({ page, context }) => {
  await signIn(page, "demo-reception");
  await expect(page.getByTestId("front-desk")).toBeVisible();
  // The desk reserves its numbers while online.
  await page.waitForTimeout(2000);

  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  const banner = page.getByRole("status").filter({ hasText: "Offline" });
  await expect(banner).toBeVisible();

  const issued: { name: string; at: number }[] = [];
  const run = String(Date.now()).slice(-5);
  for (const name of [`Offline One ${run}`, `Offline Two ${run}`]) {
    await page.getByRole("button", { name: "Offline check-in" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Name" }).fill(name);
    await dialog.getByLabel("Number").fill(`9000${String(Date.now()).slice(-6)}`);
    await dialog.getByRole("checkbox", { name: /Your name and mobile/ }).check();
    issued.push({ name, at: Date.now() });
    await page.getByRole("button", { name: "Issue and print" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await expect(banner).toContainText("2 waiting to send");

  await page.waitForTimeout(2000);
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText(/Sending \d+ offline check-ins/)).toHaveCount(0, { timeout: 20_000 });

  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    const r = await c.query(
      `select p.name, v.checked_in_at, q.state, q.entered_at from public.visits v join public.persons p on p.id = v.person_id
         join public.queue_entries q on q.visit_id = v.id
       where p.name = any ($1) and v.created_at > now() - interval '5 minutes' order by v.checked_in_at`, [issued.map((x) => x.name)]);
    expect(r.rows.map((x) => x.name)).toEqual(issued.map((x) => x.name));
    for (const [i, row] of r.rows.entries()) {
      expect(row.state).toBe("waiting");
      // Arrival is the time it was issued offline, not the time it was sent.
      expect(Math.abs(new Date(row.checked_in_at).getTime() - issued[i]!.at)).toBeLessThan(5000);
      expect(new Date(row.entered_at).getTime()).toBe(new Date(row.checked_in_at).getTime());
    }
  } finally {
    await c.end();
  }
});
