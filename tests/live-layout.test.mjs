import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";

test("live reading keeps the passage, browsing position and pin across layouts", async (t) => {
  const server = await readerServer(t, false);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1250, height: 855 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    const notes = Array.from({ length: 43 }, (_, i) => ({
      id: i + 1,
      fragment: `Station ${i}`,
      author: `Reader ${i}`,
      body:
        i === 10
          ? "A long explanation. ".repeat(130)
          : `Commentary for station ${i}.`,
    }));
    const lrc = notes
      .map(
        (n, i) =>
          `[${Math.floor(i / 12)}:${String((i * 5) % 60).padStart(2, "0")}]${n.fragment}`,
      )
      .join("\n");
    localStorage.setItem('liner:"train"', lrc);
    window.track = {
      id: "train",
      title: "Stations",
      artist: "Demo",
      album: "Demo",
      playing: true,
      position: 110100,
      duration: 225000,
    };
    window.seeks = [];
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "playback") return structuredClone(window.track);
        if (cmd === "has_token") return true;
        if (cmd === "genius" && args.query)
          return [{ id: 1, title: "Stations", artist: "Demo" }];
        if (cmd === "genius" && args.song) return notes;
        if (cmd === "seek") window.seeks.push(args.positionMs);
        return null;
      },
    };
  });
  await page.goto(server.resolvedUrls.local[0]);
  const change = async (name) => {
    await page.getByText("Track options", { exact: true }).click();
    await page
      .getByRole("navigation", { name: "Live layout" })
      .getByRole("button", { name, exact: true })
      .click();
  };
  const atQuarter = async (selector, index) => {
    await page.waitForFunction(
      ([selector, index]) => {
        const target = document.querySelector(
          selector + ` [data-line="${index}"]`,
        );
        if (!target) return false;
        const el = target.getBoundingClientRect(),
          parent = document.querySelector(selector).getBoundingClientRect();
        return (
          Math.abs(el.top + el.height / 2 - parent.top - parent.height / 4) < 3
        );
      },
      [selector, index],
    );
  };
  const current = page.locator(".line[aria-current]");
  const noteInView = async (selector, id) => {
    const visible = await page
      .locator(selector + ` [data-credit="${id}"]`)
      .evaluate((el, sel) => {
        const r = el.getBoundingClientRect(),
          pane = el.closest(sel).getBoundingClientRect();
        return r.bottom > pane.top && r.top < pane.bottom;
      }, selector);
    assert.ok(visible, `Expected note ${id} in ${selector}`);
  };
  await page.locator(".note[aria-current]").waitFor();
  await atQuarter(".lines", 22);
  await change("Inline");
  await atQuarter(".live-document", 22);
  assert.equal(await current.innerText(), "Station 22");
  assert.equal(await page.locator(".inline-note[open]").count(), 43);
  await page.evaluate(() => (window.track.position = 145100));
  await atQuarter(".live-document", 29);
  assert.equal(await current.innerText(), "Station 29");
  await change("Two columns");
  await atQuarter(".lines", 29);
  await page.locator(".insights").focus();
  await page.keyboard.press("Home");
  await page.getByText("Browsing", { exact: true }).waitFor();
  await page.waitForFunction(
    () => document.querySelector(".insights").scrollTop === 0,
  );
  await page
    .locator('[data-credit="11"]')
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await noteInView(".insights", 11);
  await change("Inline");
  await noteInView(".live-document", 11);
  await page.evaluate(() => (window.track.position = 170100));
  await current.filter({ hasText: "Station 34" }).waitFor();
  await noteInView(".live-document", 11);
  await change("Two columns");
  await noteInView(".insights", 11);
  await atQuarter(".lines", 10);
  await page.getByRole("button", { name: "Resume live" }).click();
  await atQuarter(".lines", 34);
  await page.getByRole("button", { name: "Footnote 18", exact: true }).click();
  await change("Inline");
  await atQuarter(".live-document", 17);
  await page.locator('.inline-note.pinned[data-credit="18"]').waitFor();
  await change("Two columns");
  await page.locator('.note.pinned[data-credit="18"]').waitFor();
  await page.getByRole("button", { name: "Resume live" }).click();
  await change("Inline");
  await page.getByText("Collapse all").click();
  assert.equal(await page.locator(".inline-note[open]").count(), 0);
  await page.getByText("Expand all").click();
  assert.equal(await page.locator(".inline-note[open]").count(), 43);
  assert.deepEqual(await page.evaluate(() => window.seeks), []);
  await page.reload();
  await page.locator(".live-document .inline-note[aria-current]").waitFor();
  await atQuarter(".live-document", 22);
});
