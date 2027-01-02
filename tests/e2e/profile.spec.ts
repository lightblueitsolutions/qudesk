import { deflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

/** A plain picture of one colour. */
function png(side: number): Buffer {
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const part = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(side, 0); head.writeUInt32BE(side, 4); head[8] = 8; head[9] = 2;
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(side * 3, 120)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part("IHDR", head), part("IDAT", deflateSync(Buffer.concat(Array(side).fill(line)))), part("IEND", Buffer.alloc(0))]);
}

test("My profile: names, the display name in the menu, and a photo", async ({ page }) => {
  await signIn(page, "demo-desk", "demo-desk@example.invalid");
  await page.goto("/profile");
  const main = page.getByRole("main");
  const was = await main.getByLabel("Preferred name (optional)").inputValue();
  await main.getByLabel("Preferred name (optional)").fill("Dee");
  await main.getByLabel("Employee ID").fill("E-042");
  await main.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("profile-name")).toHaveText("Dee · E-042");
  await main.getByLabel("Preferred name (optional)").fill(was);
  await main.getByLabel("Employee ID").fill("");
  await main.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("profile-name")).not.toContainText("E-042");

  const file = main.getByTestId("photo-file");
  await file.setInputFiles({ name: "small.png", mimeType: "image/png", buffer: png(80) });
  await expect(main.getByText("The picture is too small.")).toBeVisible();
  await file.setInputFiles({ name: "me.png", mimeType: "image/png", buffer: png(400) });
  const shown = page.getByTestId("profile-row").getByTestId("avatar-photo");
  await expect(shown).toBeVisible();
  await expect.poll(() => shown.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(288);
  await main.getByRole("button", { name: "Remove photo" }).click();
  await expect(page.getByTestId("avatar-photo")).toHaveCount(0);
});

test("My profile: a refused save and a lost line keep what was typed", async ({ page }) => {
  await signIn(page, "demo-desk", "demo-desk@example.invalid");
  await page.goto("/profile");
  const main = page.getByRole("main");
  const first = main.getByLabel("First name"), id = main.getByLabel("Employee ID"), save = main.getByRole("button", { name: "Save", exact: true });
  const was = await first.inputValue();
  await first.fill("  ");
  await id.fill("E-777");
  await save.click();
  await expect(main.getByRole("alert").first()).toBeVisible();
  await expect(id).toHaveValue("E-777");
  await first.fill(was);
  await page.route("**/profile", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await save.click();
  await expect(main.getByText("The connection was lost")).toBeVisible();
  await expect(id).toHaveValue("E-777");
  await page.unroute("**/profile");
  await id.fill("");
  await save.click();
  await expect(main.getByText("Saved.")).toBeVisible();
});

test("letter keys can be switched off, and then a letter alone does nothing", async ({ page }) => {
  await signIn(page, "demo-reception", "demo-reception@example.invalid");
  await page.goto("/profile");
  const button = page.getByTestId("letter-keys");
  if ((await button.textContent())?.includes("on")) { await button.click(); await expect(button).toHaveText("Switch off letter keys"); }
  await button.click();
  await expect(button).toHaveText("Switch on letter keys");
  await page.goto("/");
  await expect(page.getByTestId("front-desk")).toBeVisible();
  await page.waitForLoadState("networkidle");
  // The desk opens with the cursor in its search box, where a letter is only text.
  const leaveBox = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await leaveBox();
  for (const k of ["b", "w"]) { await page.keyboard.press(k); await expect(page.locator("dialog[open]")).toHaveCount(0); }
  await page.goto("/profile");
  await button.click();
  await expect(button).toHaveText("Switch off letter keys");
  await page.goto("/");
  await expect(page.getByTestId("front-desk")).toBeVisible();
  await expect(async () => { await leaveBox(); await page.keyboard.press("w"); await expect(page.locator("dialog[open]")).toBeVisible({ timeout: 500 }); }).toPass();
});
