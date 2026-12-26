import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { signIn } from "./helpers";

/**
 * What the thermal printer receives (03 §13, ux-spec 12.30): one page, 80 mm wide, as long as
 * the slip, and no text outside the 72 mm a print head can reach, also with very long names.
 */
const LONG = "Venkatanarasimharajuvaripeta Balasubramaniam Krishnamoorthy Iyengar";
const MM = 72 / 25.4;

async function onDemo<T>(run: (c: Client, location: string) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    const { rows } = await c.query(`select l.id from public.locations l join public.entities e on e.id = l.entity_id where e.slug = 'demo' and l.deleted_at is null order by l.created_at limit 1`);
    return await run(c, rows[0].id);
  } finally {
    await c.end();
  }
}

/** The page sizes in a PDF as Chrome writes them, in mm. */
async function pages(page: Page): Promise<{ width: number; height: number }[]> {
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  return [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => ({ width: Number(m[1]) / MM, height: Number(m[2]) / MM }));
}

async function fitsThePaper(page: Page) {
  await expect(page.locator(".qd-printpage")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  const outside = await page.locator(".qd-printpage").evaluate((slip) => {
    const box = slip.getBoundingClientRect();
    const range = document.createRange();
    const out: string[] = [];
    const walk = document.createTreeWalker(slip, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent?.trim()) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.left < box.left - 0.5 || r.right > box.right + 0.5) out.push(n.textContent);
    }
    return { out, mm: box.width / (96 / 25.4) };
  });
  expect(outside.out).toEqual([]);
  expect(outside.mm).toBeCloseTo(72, 0);
  const got = await pages(page);
  expect(got).toHaveLength(1);
  expect(got[0]!.width).toBeCloseTo(80, 0);
  // As long as the slip itself, not a sheet of office paper.
  const slip = await page.locator(".qd-printpage").evaluate((el) => el.getBoundingClientRect().height / (96 / 25.4));
  expect(got[0]!.height).toBeGreaterThanOrEqual(slip);
  expect(got[0]!.height).toBeLessThan(slip + 5);
}

test("a token prints on 80 mm paper, one page, nothing cut off", async ({ page }) => {
  await onDemo(async (c, location) => {
    const { rows } = await c.query(
      `select v.id visit, p.id provider, p.name from public.visits v join public.queue_entries q on q.visit_id = v.id join public.providers p on p.id = q.provider_id
       where v.location_id = $1 order by v.checked_in_at desc limit 1`, [location]);
    const { visit, provider, name } = rows[0];
    await signIn(page, "demo-reception");
    try {
      await c.query(`update public.providers set name = $2 where id = $1`, [provider, LONG]);
      await page.goto(`/print/token/${visit}`);
      await expect(page.getByText(LONG)).toBeVisible();
      await fitsThePaper(page);
      await page.locator(".qd-printpage").screenshot({ path: "test-results/screens/print-token.png" });
    } finally {
      await c.query(`update public.providers set name = $2 where id = $1`, [provider, name]);
    }
  });
});

test("a pickup slip shows received to ready and fits the paper", async ({ page }) => {
  await onDemo(async (c, location) => {
    const { rows } = await c.query(
      `select o.id, o.opened_at, o.started_at, o.ready_at, v.person_id person, p.name from public.pipeline_orders o join public.visits v on v.id = o.visit_id join public.persons p on p.id = v.person_id
       where o.location_id = $1 and o.ready_at is not null order by o.opened_at desc limit 1`, [location]);
    const o = rows[0];
    await signIn(page, "demo-prep");
    try {
      // A job that skipped the timed stage: it was started and ready in the same moment.
      await c.query(`update public.pipeline_orders set opened_at = $2::timestamptz, ready_at = $2::timestamptz + interval '25 minutes', started_at = $2::timestamptz + interval '25 minutes' where id = $1`, [o.id, o.opened_at]);
      await c.query(`update public.persons set name = $2 where id = $1`, [o.person, LONG]);
      await page.goto(`/print/slip/${o.id}`);
      await expect(page.getByText("Took 25 min")).toBeVisible();
      await fitsThePaper(page);
      await page.locator(".qd-printpage").screenshot({ path: "test-results/screens/print-slip.png" });
    } finally {
      await c.query(`update public.pipeline_orders set opened_at = $2, ready_at = $3, started_at = $4 where id = $1`, [o.id, o.opened_at, o.ready_at, o.started_at]);
      await c.query(`update public.persons set name = $2 where id = $1`, [o.person, o.name]);
    }
  });
});
