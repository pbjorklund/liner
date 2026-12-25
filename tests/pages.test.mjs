import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

test("GitHub Pages: self-contained sleeve, reader gallery and access link under /liner/", async (t) => {
  const server = await preview({
    configFile: false,
    base: "/liner/",
    build: { outDir: "site" },
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (!response.ok()) errors.push(response.url());
  });
  const base = server.resolvedUrls.local[0];
  await page.route("**/*", (route) => {
    if (route.request().url().startsWith(base)) return route.continue();
    errors.push(route.request().url());
    return route.abort();
  });
  await page.goto(base);
  await page.evaluate(() => document.fonts.ready);
  assert.equal(
    await page.evaluate(
      () =>
        Array.from(document.fonts).filter((f) => f.status === "loaded").length,
    ),
    3,
  );
  for (const width of [320, 390, 740, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 840 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    const flip = await page.locator(".flip").boundingBox();
    assert.ok(flip.x + flip.width <= width);
    const headline = await page.locator("h1 em").boundingBox();
    const sleeve = await page.locator(".sleeve").boundingBox();
    assert.ok(
      headline.x + headline.width < sleeve.x ||
        headline.y + headline.height < sleeve.y,
    );
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 860 });
    const flip = page.getByRole("button", { name: "Flip the record sleeve" });
    await flip.click();
    assert.equal(await flip.getAttribute("aria-pressed"), "true");
    assert.match(
      await page.locator("#jacket-description").textContent(),
      /Lester Young/i,
    );
    await page.keyboard.press("Enter");
    assert.equal(await flip.getAttribute("aria-pressed"), "false");
    await page.getByText("See it in action").click();
    assert.equal(new URL(page.url()).hash, "#reader");
    for (const name of [
      "follow",
      "pin",
      "artwork",
      "tv",
      "android",
      "reader",
    ]) {
      const tab = page.locator(`[data-view="${name}"]`);
      await tab.click();
      assert.equal(await tab.getAttribute("aria-pressed"), "true");
      assert.equal(
        await page.locator(".screen img").getAttribute("src"),
        `screens/${name}.webp`,
      );
      await page.locator(".screen img").evaluate((image) => image.decode());
      await page.locator(".screen").click();
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    }
    await page.locator("[data-view=reader]").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(
      await page.locator("[data-view=follow]").getAttribute("aria-pressed"),
      "true",
    );
    await page.locator('nav a[href="#get"]').click();
    assert.equal(new URL(page.url()).hash, "#get");
    assert.equal(
      await page
        .getByRole("link", { name: "MIT License" })
        .getAttribute("href"),
      "https://github.com/pbjorklund/liner/blob/main/LICENSE",
    );
    assert.equal(
      await page.locator(".access .cta").getAttribute("href"),
      "https://github.com/pbjorklund/liner#build-from-source",
    );
  }
  assert.deepEqual(errors, []);
  const local = await browser.newPage();
  local.on("requestfailed", (request) => errors.push(request.url()));
  await local.goto(new URL("../site/index.html", import.meta.url).href);
  await local.evaluate(() => document.fonts.ready);
  assert.deepEqual(
    await local.evaluate(() =>
      Array.from(document.fonts, (font) => font.status),
    ),
    ["loaded", "loaded", "loaded"],
  );
  assert.deepEqual(errors, []);
});
