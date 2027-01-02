import fs from "node:fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { APP_FILES, TV_APP, VOICE_FILES } from "../../lib/app-files/files";
import { callKeys } from "../../lib/tv/voice";
import { readList } from "../../lib/tv/voice-pack";
import { E2E } from "./env";
import { asDemo, signIn } from "./helpers";

/**
 * The waiting-area TV on its own (03 §12, D-0401): it pairs with a code, shows and speaks a call,
 * keeps speaking when the voice can no longer be fetched, also after it was switched off and on,
 * and never speaks a call it missed.
 */
test.use({ launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] } }); // as the TV app allows it

const key = process.env.SUPABASE_SECRET_KEY ?? "";
const files = process.env.E2E_APP_FILES ?? "app-files";
const store = `${E2E.supabaseUrl}/storage/v1/object/${APP_FILES}`;
/** The real voice, put where the workflow "App files" puts it. */
const packs = Object.fromEntries(Object.entries(VOICE_FILES).map(([l, f]) => [l, `${files}/${f.path}`]));
const sizes = (language: string) => {
  const { list } = readList(fs.readFileSync(packs[language]!));
  return (k: string) => list.clips[k]![1];
};
async function add(path: string, type: string, body: Uint8Array<ArrayBuffer>) {
  const r = await fetch(`${store}/${path}`, { method: "POST", headers: { apikey: key, "Content-Type": type }, body });
  expect([200, 400, 409], await r.text()).toContain(r.status); // 400 or 409: there from an earlier run
}

test.beforeAll(async () => {
  for (const [l, f] of Object.entries(VOICE_FILES)) await add(f.path, "application/octet-stream", new Uint8Array(fs.readFileSync(packs[l]!)));
});

/** Every clip that was played to its end, by its size: a clip has no other name once it is a sound. */
async function listen(context: BrowserContext) {
  await context.addInitScript(() => {
    const w = window as unknown as { heard: number[] };
    w.heard = [];
    const size = new Map<string, number>();
    const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b: Blob) => { const u = make(b); size.set(u, b.size); return u; };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      this.addEventListener("ended", () => w.heard.push(size.get(this.src) ?? -1));
      return play.call(this);
    };
  });
}
const heard = (p: Page) => p.evaluate(() => (window as unknown as { heard: number[] }).heard);

async function desk1() {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    return (await c.query(
      `select c.id, c.number, s.id shift, (select r.id from public.counters r where r.location_id = c.location_id and r.name = 'Reception' and r.deleted_at is null) reception
       from public.counters c join public.shifts s on s.counter_id = c.id and s.status = 'active' and now() between s.starts_at and s.ends_at
       where c.name = 'Desk 1' and c.deleted_at is null limit 1`)).rows[0] as { id: string; number: number; shift: string; reception: string };
  } finally {
    await c.end();
  }
}

test("a TV pairs, speaks a call from its own copy of the voice, and stays silent about what it missed", async ({ browser, page }) => {
  test.setTimeout(240_000);
  const desk = await desk1();
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await listen(context);
  const tv = await context.newPage();
  await tv.goto("/tv");
  const code = (await tv.locator(".qd-tvs__code").innerText()).replace(/\s/g, "");
  expect(code).toMatch(/^\d{6}$/);

  await signIn(page, "demo-manager");
  await page.goto("/settings/displays");
  const row = page.getByRole("row").filter({ hasText: "Lounge TV" }).first();
  await row.getByRole("button", { name: "Pair", exact: true }).click();
  await page.getByRole("dialog").getByLabel("Code on the TV").fill(code);
  await page.getByRole("dialog").getByRole("button", { name: "Pair", exact: true }).click();
  await expect(tv.getByTestId("tv")).toBeVisible({ timeout: 20_000 });

  // It keeps the whole voice of both languages.
  await expect.poll(() => tv.evaluate(async () => (await (await caches.open("qudesk-voice-v1")).keys()).length), { timeout: 60_000 }).toBe(2);

  const call = async () => {
    await asDemo("demo-reception", `select public.walk_in(gen_random_uuid(), $1) r`, [{ shift_id: desk.shift, name: "Tv Check", no_mobile: true, source_counter_id: desk.reception, override_reason: "Test" }]);
    const r = await asDemo<Record<string, unknown>>("demo-arjun", `select public.call_next(gen_random_uuid(), $1) r`, [desk.id]);
    expect(r).toBeTruthy();
  };
  /** What the TV says for the token it shows now. */
  const spoken = (token: string) => ["en", "ml"].flatMap((l) =>
    callKeys({ seq: 0, number: Number(token.split("-").at(-1)), letter: /^([A-Z])-/.exec(token)?.[1]?.toLowerCase() ?? null, counter_id: desk.id, counter_number: desk.number, recall: 0 }, false, l).map(sizes(l)));

  await call();
  await expect(tv.getByTestId("tv-call")).toBeVisible({ timeout: 10_000 });
  await tv.screenshot({ path: "test-results/screens/tv-call.png" });
  const first = (await tv.locator(".qd-tvs__call-token").innerText()).trim();
  await expect.poll(() => heard(tv), { timeout: 30_000 }).toEqual(spoken(first));

  // The place of the voice can't be reached any more, and the TV is switched off and on.
  let asked = 0;
  await context.route(`**/${APP_FILES}/**`, (r) => { asked++; return r.abort(); });
  await tv.reload();
  await expect(tv.getByTestId("tv")).toBeVisible({ timeout: 20_000 });
  await call();
  await expect(tv.getByTestId("tv-call")).toBeVisible({ timeout: 10_000 });
  const second = (await tv.locator(".qd-tvs__call-token").innerText()).trim();
  expect(second).not.toBe(first);
  await expect.poll(() => heard(tv), { timeout: 30_000 }).toEqual(spoken(second));
  expect(asked).toBe(0);

  // A call made while the TV had no internet is shown when it is back, and never spoken.
  await context.setOffline(true);
  await expect(tv.locator(".qd-tvs__offline")).toBeVisible({ timeout: 20_000 });
  await call();
  await context.setOffline(false);
  await expect(tv.locator(".qd-tvs__offline")).toHaveCount(0, { timeout: 30_000 });
  await expect(tv.getByTestId("tv-duo")).not.toContainText(new RegExp(`(^|\\D)${second}(\\D|$)`), { timeout: 10_000 });
  await tv.waitForTimeout(3_000);
  expect(await heard(tv)).toEqual(spoken(second));

  // The settings page plays the same voice without keeping it.
  await listen(page.context());
  await page.goto("/settings/displays");
  await page.getByRole("row").filter({ hasText: "Lounge TV" }).first().getByTestId("voice-play-here").click();
  await expect(page.getByText("Played in this browser.")).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => caches.has("qudesk-voice-v1"))).toBe(false);
});

test("the short address of the TV app leads to the app once it is there, and nobody else can add files", async ({ request }) => {
  const get = () => request.get("/tv.apk", { maxRedirects: 0 });
  const before = await get();
  if (before.status() === 404) expect(await before.text()).toContain("not ready for download");
  await add(TV_APP.path, "application/vnd.android.package-archive", new Uint8Array([80, 75, 3, 4]));
  const after = await get();
  expect(after.status()).toBe(302);
  expect(after.headers().location).toContain(`/${APP_FILES}/${TV_APP.path}`);

  const ask = (headers: Record<string, string>) => request.post("/api/jobs/app-files", { headers, data: { path: "tv/qudesk-tv-9.apk" } });
  expect((await ask({})).status()).toBe(403);
  expect((await ask({ Authorization: `Bearer ${process.env.CRON_SECRET ?? "x"}` })).status()).toBe(403);
});
