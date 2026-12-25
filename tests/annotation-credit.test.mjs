import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { preview } from "vite";

// Resolve CSS color-mix() as displayed, including non-rgb computed values.
async function contrast(nodes) {
  const values = await nodes.evaluateAll((elements) => {
    const ctx = document.createElement("canvas").getContext("2d");
    function luminance(color) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (v) => {
        const x = v / 255;
        return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const bg = luminance(getComputedStyle(document.body).backgroundColor);
    return elements.map((el) => {
      const fg = luminance(getComputedStyle(el).color);
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    });
  });
  assert.ok(values.length > 0);
  for (const value of values) assert.ok(value >= 4.5, "Contrast: " + value);
}

test("annotation state is independent of votes, theme, playback and pinning", async (t) => {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 860, height: 760 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    const track = {
      id: "1",
      artist: "Fixture",
      title: "Stations",
      album: "Example",
      playing: false,
      position: 1000,
      duration: 15000,
    };
    const notes = [
      { votes: -1, state: "verified" },
      { votes: -3, state: "accepted" },
      { votes: 0, state: "pending" },
      { votes: 13, state: "suspect" },
      { votes: 1.5, verified: true },
      { votes: "5", verified: "false" },
      {},
    ].map((props, i) => ({
      ...props,
      id: i + 1,
      fragment: "Marker " + i,
      body: "Passage " + i,
      author: "Contributor " + i,
    }));
    localStorage.setItem(
      'liner:"1"',
      notes.map((n, i) => "[00:0" + (i + 1) + "]" + n.fragment).join("\n"),
    );
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "theme")
          return location.hash === "#light"
            ? { mode: "light", bg: "#fbfaf5", fg: "#1c1c23" }
            : { mode: "dark" };
        if (cmd === "playback") return track;
        if (cmd === "has_token") return true;
        if (cmd === "genius" && args.query) return [track];
        if (cmd === "genius" && args.song) return notes;
        return null;
      },
    };
  });
  const notes = page.locator(".note");
  const color = (locator) =>
    locator.evaluate((el) => getComputedStyle(el).color);
  for (const theme of ["dark", "light"]) {
    await page.goto(server.resolvedUrls.local[0] + "#" + theme);
    await page.reload();
    await page
      .locator('html[data-theme="' + theme + '"] .note[aria-current]')
      .waitFor();
    const scores = notes.locator(".annotation-score");
    assert.deepEqual(await scores.allTextContents(), ["−1", "−3", "0", "+13"]);
    assert.deepEqual(
      await notes.locator(".annotation-state").allTextContents(),
      ["Verified", "Accepted", "Verified"],
    );
    assert.equal(
      new Set(
        await scores.evaluateAll((nodes) =>
          nodes.map((n) => getComputedStyle(n).color),
        ),
      ).size,
      3,
    );
    await contrast(
      notes.locator(".annotation-score,.annotation-state,.annotation-body"),
    );
    const live = notes.first().locator(".annotation-body");
    const quiet = notes.nth(1).locator(".annotation-body");
    assert.notEqual(await color(quiet), await color(live));
    assert.notEqual(
      await color(quiet),
      await color(notes.nth(2).locator(".annotation-body")),
    );
    const before = await color(scores.nth(1));
    await page.getByRole("button", { name: "Footnote 2", exact: true }).click();
    await page.locator(".note.pinned").waitFor();
    await page.waitForFunction(
      () =>
        getComputedStyle(document.querySelector(".note.pinned .body")).color ===
        getComputedStyle(document.querySelector(".note[aria-current] .body"))
          .color,
    );
    assert.equal(await color(scores.nth(1)), before);
    assert.equal(
      await notes.nth(1).evaluate((el) => getComputedStyle(el).opacity),
      "1",
    );
  }
});
