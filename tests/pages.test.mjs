import test from "node:test";
import assert from "node:assert/strict";
import { chromium, devices } from "playwright-core";
import { preview } from "vite";
import { readFile } from "node:fs/promises";

const { version } = JSON.parse(await readFile("package.json", "utf8"));

async function checkTouch(browser, base) {
  const page = await browser.newPage({
    ...devices["Pixel 5"],
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(4500);
  await page.goto(base);
  await page.locator("[data-view=android]").tap();
  const frame = page.locator(".phone-frame");
  await frame.locator("img").evaluate((el) => el.decode());
  await frame.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await frame.boundingBox();
  const session = await page.context().newCDPSession(page);
  async function swipe() {
    const move = (type, y) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          type === "touchEnd"
            ? []
            : [{ x: box.x + box.width / 2, y: box.y + box.height * y }],
      });
    await move("touchStart", 0.85);
    for (let i = 1; i <= 8; i++) await move("touchMove", 0.85 - i * 0.085);
    await move("touchEnd", 0);
  }
  const before = await page.evaluate(() => scrollY);
  // Wait for inertia to stop before deciding where the next swipe will land.
  // Otherwise the last swipe can move the page before we check the edge.
  let atEnd = false;
  for (let i = 0; i < 6 && !atEnd; i++) {
    await frame.evaluate((el) => {
      window.scrollSettled = false;
      el.addEventListener("scrollend", () => (window.scrollSettled = true), {
        once: true,
      });
    });
    await swipe();
    await page.waitForFunction(() => window.scrollSettled);
    atEnd = await frame.evaluate(
      (el) =>
        el.scrollTop > 0 &&
        el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
    );
  }
  assert.ok(atEnd, "swipes did not reach the end of the screenshot");
  assert.equal(await page.evaluate(() => scrollY), before);
  await swipe();
  await page.waitForFunction((y) => scrollY > y, before);
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await page.close();
}

async function verifyPhone(page) {
  const frame = page.getByRole("region", {
    name: "Scrollable Android screenshot",
  });
  const image = frame.getByRole("img");
  assert.equal(await image.getAttribute("src"), "screens/android.webp");
  await image.evaluate((el) => el.decode());
  assert.ok(
    await frame.evaluate(
      (el) => el.scrollHeight > el.clientHeight * 2 && el.scrollTop === 0,
    ),
  );
  assert.equal(await page.locator(".screen").isVisible(), false);
  await frame.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await frame.focus();
  async function scroll(action, end) {
    await frame.evaluate((el) => {
      window.scrollSettled = false;
      el.addEventListener(
        "scrollend",
        () => {
          window.scrollSettled = true;
        },
        { once: true },
      );
    });
    await action();
    await page.waitForFunction(() => window.scrollSettled);
    const offset = await frame.evaluate(
      (el, end) =>
        end ? el.scrollHeight - el.clientHeight - el.scrollTop : el.scrollTop,
      end,
    );
    assert.ok(Math.abs(offset) <= 1, "position after scroll: " + offset);
  }
  await scroll(() => page.keyboard.press("End"), true);
  await scroll(() => page.keyboard.press("Home"), false);
  // A wheel turn that starts at the end of the screenshot moves the page.
  await frame.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await frame.hover();
  await page.waitForTimeout(300);
  assert.ok(
    await frame.evaluate(
      (el) =>
        el.querySelector("img").getBoundingClientRect().bottom <=
        el.getBoundingClientRect().bottom,
    ),
  );
  const before = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 500);
  await page.waitForFunction((y) => scrollY > y, before);
  await page.keyboard.press("Tab");
  assert.equal(
    await frame.evaluate((el) => el.contains(document.activeElement)),
    false,
  );
  assert.equal(await page.getByRole("dialog").count(), 0);
}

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
    2,
  );
  for (const width of [320, 390, 740, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 840 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    const flip = await page.locator(".flip").boundingBox();
    assert.ok(flip.x + flip.width <= width);
    const headline = await page.locator("h1").evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().toJSON();
    });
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
    await page.getByText("Browse screenshots").click();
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
      if (name === "android") {
        await verifyPhone(page);
        continue;
      }
      assert.equal(await page.locator(".phone-frame").isVisible(), false);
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
        .getByRole("link", { name: "MITNC-1.1 License" })
        .getAttribute("href"),
      "https://github.com/pbjorklund/liner/blob/main/LICENSE",
    );
    for (const [platform, path] of [
      ["Desktop", "tag/v" + version],
      [
        "Android",
        "download/v" + version + "/Liner-" + version + "-android-debug.apk",
      ],
    ]) {
      const link = page.getByRole("link", { name: platform + " " + version });
      assert.equal(
        await link.getAttribute("href"),
        "https://github.com/pbjorklund/liner/releases/" + path,
      );
      const box = await link.boundingBox();
      assert.ok(box.width > 0 && box.x >= 0 && box.x + box.width <= width);
    }
  }
  assert.deepEqual(errors, []);
  await checkTouch(browser, base);
  const local = await browser.newPage();
  local.on("requestfailed", (request) => errors.push(request.url()));
  await local.goto(new URL("../site/index.html", import.meta.url).href);
  await local.evaluate(() => document.fonts.ready);
  assert.deepEqual(
    await local.evaluate(() =>
      Array.from(document.fonts, (font) => font.status),
    ),
    ["loaded", "loaded"],
  );
  assert.deepEqual(errors, []);
});
