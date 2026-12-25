import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

// Fit two identical phrases just inside the available width. A wider active
// font would force the final word of each phrase onto an extra line.
async function checkRows(page, selector) {
  const rows = page.locator(selector);
  await rows.first().waitFor();
  const measure = () =>
    rows.evaluateAll((elements) =>
      elements.slice(0, 2).map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el.querySelector("span") ?? el);
        const widths = Array.from(range.getClientRects())
          .filter((r) => r.width > 0)
          .map((r) => r.width);
        return { widths, height: el.getBoundingClientRect().height };
      }),
    );
  await rows.first().evaluate(async (el) => {
    await document.fonts.ready;
    el.style.width = "max-content";
    const width = Math.ceil(el.getBoundingClientRect().width) + 1;
    el.style.width = width + "px";
    const next =
      el.closest(".row")?.nextElementSibling?.querySelector(".line") ??
      el.nextElementSibling;
    next.style.width = width + "px";
  });
  const initial = await measure();
  assert.deepEqual(
    initial.map((row) => row.widths.length),
    [1, 2],
  );
  for (const [position, index] of [
    [1000, 0],
    [2000, 1],
    [3000, 2],
  ]) {
    await page.evaluate((ms) => (window.track.position = ms), position);
    await page.waitForFunction(
      ([selector, index]) =>
        document
          .querySelectorAll(selector)
          [index]?.hasAttribute("aria-current"),
      [selector, index],
      { timeout: 3000 },
    );
    const highlight = await rows.nth(index).evaluate((el) => ({
      color: getComputedStyle(el).color,
      marker: getComputedStyle(el, "::before").content,
    }));
    assert.deepEqual(highlight, {
      color: "rgb(239, 197, 123)",
      marker: "none",
    });
    assert.deepEqual(
      await measure(),
      initial,
      `${selector} changed layout at ${position} ms`,
    );
  }
}

test("highlight preserves one- and two-line wrapping on desktop, narrow windows and TV", async (t) => {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1080, height: 840 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(4500);
  await page.addInitScript(() => {
    window.track = {
      title: "Fixture",
      artist: "Reader",
      album: "Tests",
      position: 0,
      duration: 10000,
      id: "1",
      playing: false,
    };
    localStorage.setItem("liner.guide.seen", "1");
    const phrase = "The west entrance";
    localStorage.setItem(
      'liner:"1"',
      `[00:01]${phrase}\n[00:02]${phrase} ${phrase}\n[00:03]End`,
    );
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd) =>
        cmd === "playback" ? structuredClone(window.track) : null,
    };
  });
  await page.goto(server.resolvedUrls.local[0]);
  await checkRows(page, ".verse .line");
  await page.setViewportSize({ width: 390, height: 700 });
  await checkRows(page, ".continuous .line");
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Enter TV mode" }).click();
  await checkRows(page, ".tv-lyrics > div > p");
});
