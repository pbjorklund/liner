import test from "node:test";
import assert from "node:assert/strict";
import { chromium, devices } from "playwright-core";
import { preview } from "vite";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packagePages } from "../scripts/package-pages.mjs";

const { version } = JSON.parse(await readFile("package.json", "utf8"));

async function checkTouch(browser, base) {
  const page = await browser.newPage({
    ...devices["Pixel 5"],
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(4500);
  await page.goto(base);
  const phone = page.frameLocator(".reader-frame");
  const frame = phone.locator(".excerpt");
  const bars = phone.getByRole("button", { name: "Bars", exact: true });
  await bars.tap();
  await phone.getByRole("region", { name: "Lyrics in bars" }).waitFor();
  await bars.tap();
  const note = phone.locator("details").first();
  await note.locator("summary").tap();
  assert.equal(await note.evaluate((el) => el.open), false);
  await note.locator("summary").tap();
  await phone.getByRole("button", { name: "Run demo", exact: true }).tap();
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
    await page
      .frames()
      .find((f) => new URL(f.url()).pathname.endsWith("/android.html"))
      .waitForFunction(() => window.scrollSettled);
    await phone
      .getByRole("button", { name: "Run demo", exact: true })
      .waitFor();
    atEnd = await frame.evaluate(
      (el) =>
        el.scrollTop > 0 &&
        el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
    );
  }
  assert.ok(atEnd, "swipes did not reach the end of the song");
  assert.equal(await page.evaluate(() => scrollY), before);
  await swipe();
  await page.waitForFunction((y) => scrollY > y, before);
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await page.close();
}

async function verifyDownloads(page, width) {
  for (const link of await page.locator("#get .cta").all()) {
    const box = await link.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width, await link.innerText());
  }
}

async function verifyMetronome(browser, base) {
  const page = await browser.newPage({ viewport: { width: 720, height: 420 } });
  await page.clock.install();
  await page.goto(base + "android.html#bars");
  await page.locator(".bar-needle").waitFor();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  const toggle = () =>
    page.locator(".demo-heading button").evaluate((el) => el.click());
  await toggle();
  let previous = 0;
  for (const [ms, word, beat] of [
    [288, "tic", 1],
    [544, "ket", 2],
    [608, "ket", 2],
    [2048, "from", 1],
  ]) {
    await page.clock.runFor(ms - previous);
    previous = ms;
    await page
      .locator('[data-pulse="' + beat + '"] [data-live]')
      .filter({ hasText: word })
      .waitFor();
    const position = await page
      .locator(".measure[aria-current]")
      .evaluate((row) => {
        const needle = document
          .querySelector(".bar-needle")
          .getBoundingClientRect();
        const box = row.getBoundingClientRect();
        return ((needle.left - box.left) / box.width) * 2000;
      });
    // The animation must track the virtual player within one 16 ms frame,
    // even between the old demo's 100 ms samples.
    assert.ok(
      Math.abs(position - (ms % 2000)) <= 17,
      "needle at " + position + " ms",
    );
  }
  await toggle();
  const needle = page.locator(".bar-needle");
  const stopped = await needle.boundingBox();
  await page.clock.runFor(2500);
  assert.deepEqual(await needle.boundingBox(), stopped);
  await page.close();
}

async function verifyDisplays(page) {
  const displays = await page
    .locator(".mode .display")
    .evaluateAll((elements) =>
      elements.map((el) => {
        const frame = el.querySelector("iframe").getBoundingClientRect();
        return {
          ratio: frame.width / frame.height,
          tv: el.classList.contains("television"),
          gap: Math.abs(el.clientHeight - frame.height),
        };
      }),
    );
  assert.equal(displays.length, 5);
  for (const { ratio, tv, gap } of displays) {
    assert.ok(Math.abs(ratio - (tv ? 16 / 9 : 16 / 10)) < 0.08);
    assert.ok(gap < 2, "Preview should fill the frame");
  }
}

async function verifyPhone(page) {
  const phone = page.frameLocator(".reader-frame");
  const pane = phone.getByRole("region", { name: "Song excerpt" });
  const run = phone.getByRole("button", { name: "Run demo", exact: true });
  const pause = phone.getByRole("button", { name: "Pause demo" });
  await run.waitFor(); // Reduced motion starts paused.
  assert.ok(await page.locator(".intro .reader-frame").isVisible());
  assert.ok(await phone.getByText(/No audio/).isVisible());
  assert.equal(await phone.locator("details[open]").count(), 6);
  await phone.getByText("Collapse all").click();
  assert.equal(await phone.locator("details[open]").count(), 0);
  await phone.getByText("Expand all").click();
  await phone.locator(".line").nth(1).click();
  assert.equal(await phone.locator(".row.live").getAttribute("data-line"), "1");
  await phone.locator(".line").last().click();
  await phone.locator('.row.live[data-line="17"]').waitFor();
  const bars = phone.getByRole("button", { name: "Bars", exact: true });
  await bars.press("Space");
  await phone.locator('.measure[aria-current][data-bar="35"]').waitFor();
  assert.equal(await bars.getAttribute("aria-pressed"), "true");
  await bars.press("Enter");
  await phone.locator('.row.live[data-line="17"]').waitFor();
  assert.equal(await bars.getAttribute("aria-pressed"), "false");
  assert.ok(await pane.evaluate((el) => el.scrollTop > 0));
  await run.click();
  await pause.click();
  await run.waitFor();
  await phone.locator(".line").first().click();
  await pane.press("End");
  await pane.evaluate(
    (el) =>
      new Promise((resolve) => {
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) resolve();
        else el.addEventListener("scrollend", resolve, { once: true });
      }),
  );
  await pane.hover();
  const before = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 500);
  await page.waitForFunction((y) => scrollY > y, before);
  assert.equal(await page.getByRole("dialog").count(), 0);
}

test("GitHub Pages: self-contained sleeve, reader gallery and access link under /liner/", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "liner-pages-"));
  const outDir = join(temp, "site");
  const revision = "a".repeat(40);
  await packagePages(outDir, revision);
  assert.deepEqual((await readdir(join(outDir, "preview"))).sort(), [
    "android.css",
    "android.js",
    "bar-notices.txt",
  ]);
  assert.doesNotMatch(
    await readFile(join(outDir, "preview/android.js"), "utf8"),
    /OfflineAudioContext|beatWorker|Choose audio file/,
  );
  const server = await preview({
    configFile: false,
    base: "/liner/",
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(async () => {
    await server.close();
    await rm(temp, { recursive: true, force: true });
  });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (!response.ok() && response.status() !== 304)
      errors.push(response.url());
  });
  const base = server.resolvedUrls.local[0];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    // Simulate a browser with unusable scripts and styles at the old URLs.
    if (
      /\.(js|css|html)$/.test(url.pathname) &&
      url.searchParams.get("v") !== revision
    ) {
      errors.push("Unversioned asset: " + url);
      return route.abort();
    }
    if (url.href.startsWith(base)) return route.continue();
    errors.push(route.request().url());
    return route.abort();
  });
  await page.goto(base);
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(
    await page.evaluate(() =>
      Array.from(document.fonts)
        .filter((f) => f.status === "loaded")
        .map((f) => f.family)
        .sort(),
    ),
    ["Anton", "DM", "Fraunces"],
  );
  for (const width of [320, 390, 740, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 840 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    assert.ok(
      await page
        .locator("footer .byline")
        .evaluate(
          (el) =>
            el.clientHeight <=
            Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
        ),
      "Footer byline wraps at " + width,
    );
    const flip = await page.locator(".flip").boundingBox();
    assert.ok(flip.x + flip.width <= width);
    const headline = await page.locator("h1").evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().toJSON();
    });
    const phone = await page.locator(".intro .reader-frame").boundingBox();
    assert.ok(
      headline.x + headline.width < phone.x ||
        headline.y + headline.height < phone.y,
    );
    assert.ok(phone.height > phone.width);
    await verifyDisplays(page);
    await verifyDownloads(page, width);
    const album = await page.locator(".album .sleeve").boundingBox();
    const gallery = await page.locator("#reader").boundingBox();
    assert.ok(album.y > gallery.y + gallery.height);
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 860 });
    // Start each viewport with the second preview's example note pinned.
    if (width === 390) await page.reload();
    await verifyPhone(page);
    await page.getByRole("link", { name: "See the artwork viewer" }).click();
    assert.equal(
      await page.locator("dialog[open] img").getAttribute("src"),
      base + "screens/artwork.webp",
    );
    await page.keyboard.press("Escape");
    const flip = page.getByRole("button", { name: "Flip the record sleeve" });
    await flip.click();
    assert.equal(await flip.getAttribute("aria-pressed"), "true");
    assert.match(
      await page.locator("#jacket-description").textContent(),
      /Lester Young/i,
    );
    await page.keyboard.press("Enter");
    assert.equal(await flip.getAttribute("aria-pressed"), "false");
    await page.getByRole("link", { name: "Try the demos" }).click();
    assert.equal(new URL(page.url()).hash, "#reader");
    assert.equal(await page.locator("#reader section").count(), 5);
    const bars = page.locator("#mode-bars");
    await bars.scrollIntoViewIfNeeded();
    const demo = bars.frameLocator("iframe");
    const grid = demo.getByRole("region", { name: "Lyrics in bars" });
    const firstBar = grid.locator('.measure[aria-current][data-bar="1"]');
    await firstBar.waitFor();
    assert.deepEqual(await demo.locator(".bar-tempo > *").allTextContents(), [
      "120 BPM",
      "4/4",
      "Demo",
    ]);
    await firstBar.locator('[data-pulse="1"]').waitFor();
    assert.equal(await grid.locator('[data-timing="estimated"]').count(), 0);
    // The page uses this split to explain how to read the grid.
    const beats = firstBar.locator(".bar-cell");
    assert.match(await beats.nth(0).textContent(), /tic$/);
    assert.match(await beats.nth(1).textContent(), /^ket/);
    assert.equal(
      await grid.locator(".measure[aria-current] .bar-cell").count(),
      4,
    );
    assert.ok(await grid.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await grid.locator('button[data-tone]:not([data-tone=""])').first().click();
    await grid.locator('button[aria-pressed="true"]').first().waitFor();
    await demo.getByText("Resume live").click();
    await demo.getByText("Run demo").click();
    await grid.locator('.measure[aria-current][data-bar="2"]').waitFor();
    await demo.getByText("Pause demo").click();
    for (const name of ["follow", "pin", "tv", "reader"]) {
      const section = page.locator("#mode-" + name);
      await section.scrollIntoViewIfNeeded();
      const frame = section.frameLocator("iframe");
      if (name === "follow") {
        await frame
          .getByRole("button", { name: "Footnote 1", exact: true })
          .click();
        await frame.locator(".note.pinned").waitFor();
        await frame.getByText("Resume live").click();
      } else if (name === "pin") {
        await frame.locator(".note.pinned").waitFor();
        await frame.getByText("Resume live").click();
        await frame.locator(".note.pinned").waitFor({ state: "detached" });
      } else if (name === "tv") {
        const info = await frame.locator(".tv-info").boundingBox();
        const lyrics = await frame.locator(".tv-lyrics").boundingBox();
        assert.ok(
          info.x + info.width < lyrics.x,
          "TV notes should stay beside the lyrics",
        );
        await frame.getByRole("button", { name: "Next" }).click();
        await frame.getByText("Resume live").click();
        await frame.getByRole("button", { name: "Run demo" }).click();
        await frame.getByRole("button", { name: "Pause demo" }).click();
      } else {
        await frame.getByText("Collapse all").click();
        assert.equal(await frame.locator("details[open]").count(), 0);
        assert.equal(await frame.locator(".demo-heading").count(), 0);
        await frame.getByText("Expand all").click();
      }
      await section.getByRole("link").click();
      const image = page.locator("dialog[open] img");
      assert.equal(
        await image.getAttribute("src"),
        base + "screens/" + name + ".webp",
      );
      await image.evaluate((el) => el.decode());
      await page.keyboard.press("Escape");
    }
    for (const frame of page.frames()) {
      assert.equal(
        await frame
          .locator(
            'audio, video, input[type="range"], .lucide-play, .lucide-pause',
          )
          .count(),
        0,
      );
      assert.equal(
        await frame.getByRole("button", { name: /^play\b/i }).count(),
        0,
      );
    }
    await page.locator('nav a[href="#get"]').click();
    assert.equal(new URL(page.url()).hash, "#get");
    assert.equal(
      await page
        .getByRole("link", { name: "MIT + No Capture License (MITNC-1.1)" })
        .getAttribute("href"),
      "https://github.com/pbjorklund/liner/blob/main/LICENSE",
    );
    const footer = page.getByRole("contentinfo");
    assert.ok(
      await footer
        .getByText(
          "Liner is an unofficial project. It is not affiliated with Genius, record.club or any other service mentioned here.",
          { exact: true },
        )
        .isVisible(),
    );
    for (const [name, url] of [
      ["Patrik Björklund", "https://www.pbjorklund.com/"],
      ["My record.club profile", "https://record.club/pbjorklund/"],
    ]) {
      const link = footer.getByRole("link", { name });
      assert.equal(await link.getAttribute("href"), url);
      assert.ok(await link.isVisible());
    }
    const support = page.locator("#get");
    assert.ok(await support.getByText(/On macOS/).isVisible());
    assert.ok(
      await support
        .getByText("Sign in with Genius", { exact: true })
        .isVisible(),
    );
    const android = support.getByText(/To match songs automatically/);
    assert.match(
      await android.innerText(),
      /sign in with Genius and grant notification access/,
    );
    assert.ok(await android.getByText("Liner now playing").isVisible());
    assert.ok(await support.getByText(/without signing in/).isVisible());
    for (const [name, path] of [
      ["View desktop downloads", "tag/v" + version],
      [
        "Download Android test APK",
        "download/v" + version + "/Liner-" + version + "-android-debug.apk",
      ],
    ]) {
      const link = page.getByRole("link", { name, exact: true });
      assert.equal(
        await link.getAttribute("href"),
        "https://github.com/pbjorklund/liner/releases/" + path,
      );
      const box = await link.boundingBox();
      assert.ok(box.width > 0 && box.x >= 0 && box.x + box.width <= width);
    }
  }
  assert.deepEqual(errors, []);
  await verifyMetronome(browser, base);
  await checkTouch(browser, base);
  const local = await browser.newPage();
  local.on("requestfailed", (request) => errors.push(request.url()));
  await local.goto(new URL("../site/index.html", import.meta.url).href);
  await local.evaluate(() => document.fonts.ready);
  const live = local.frameLocator(".reader-frame");
  await live.getByRole("button", { name: "Pause demo" }).waitFor();
  await live.locator('.row.live[data-line="1"]').waitFor({ timeout: 8000 });
  // With normal motion the phone runs, but the separate Bars example waits.
  const barsDemo = local.locator("#mode-bars");
  await barsDemo.scrollIntoViewIfNeeded();
  const barsFrame = barsDemo.frameLocator("iframe");
  await barsFrame.getByRole("button", { name: "Run demo" }).waitFor();
  await barsFrame.locator('.measure[aria-current][data-bar="1"]').waitFor();
  assert.deepEqual(
    await local.evaluate(() =>
      Array.from(document.fonts, (font) => font.status),
    ),
    ["loaded", "loaded", "loaded"],
  );
  assert.deepEqual(errors, []);
});
