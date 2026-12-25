import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

test("desktop starts at the top, follows from the quarter mark and releases on rewind", async (t) => {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1440, height: 940 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(4500);
  await page.addInitScript(() => {
    localStorage.setItem("liner.guide.seen", "1");
    window.track = {
      title: "Station",
      artist: "Fixture",
      album: "Collection",
      id: "1",
      position: 0,
      duration: 45000,
      playing: false,
    };
    localStorage.setItem(
      'liner:"1"',
      Array.from(
        { length: 40 },
        (_, i) =>
          "[00:" + String(i + 1).padStart(2, "0") + "]Station marker " + i,
      ).join("\n"),
    );
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "playback") return structuredClone(window.track);
        if (cmd === "has_token") return true;
        if (cmd === "genius" && args.query)
          return [{ id: 1, title: "Station", artist: "Fixture" }];
        if (cmd === "genius" && args.song)
          return Array.from({ length: 40 }, (_, id) => ({
            id: id + 1,
            fragment: "Station marker " + id,
            body: "Annotation " + id,
          }));
        return null;
      },
    };
  });
  await page.goto(server.resolvedUrls.local[0]);
  const pane = page.locator(".lines");
  const first = page.locator('[data-line="0"]');
  await first.waitFor();
  await page.locator(".note").first().waitFor();
  const inset = (await first.boundingBox()).y - (await pane.boundingBox()).y;
  assert.ok(inset >= 0 && inset < 16);
  for (const i of [0, 2, 14, 22, 39, 1]) {
    await page.evaluate(
      (index) => (window.track.position = (index + 1) * 1000),
      i,
    );
    const row = page.locator('.live[data-line="' + i + '"]');
    await row.waitFor();
    const r = await row.boundingBox(),
      box = await pane.boundingBox();
    if (i < 3) {
      assert.equal(await pane.evaluate((el) => el.scrollTop), 0);
      assert.ok(r.y - box.y < box.height / 4);
    } else {
      const target = box.y + box.height / 4;
      const heading = await page
        .locator(".note[aria-current] header")
        .boundingBox();
      assert.ok(Math.abs(r.y + r.height / 2 - target) < 2);
      assert.ok(Math.abs(heading.y + heading.height / 2 - target) < 2);
    }
  }
});
