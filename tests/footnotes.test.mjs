import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

test("footnote gutter stays blue and underlines only the selected passage", async (t) => {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 950, height: 720 } });
  page.setDefaultTimeout(4500);
  await page.addInitScript(() => {
    const track = {
      id: "1",
      artist: "Fixture",
      title: "Markers",
      album: "Example",
      playing: false,
      position: 1200,
      duration: 8000,
    };
    localStorage.setItem(
      'liner:"1"',
      "[00:01]First marker\n[00:03]Second marker\n[00:04]Continued",
    );
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "playback") return track;
        if (cmd === "has_token") return true;
        if (cmd === "genius" && args.query) return [track];
        if (cmd === "genius" && args.song)
          return [
            { id: 1, fragment: "First marker", body: "First note", votes: 12 },
            { id: 2, fragment: "Second marker Continued", body: "Second note" },
          ];
        return null;
      },
    };
  });
  await page.goto(server.resolvedUrls.local[0]);
  const mark = page.getByRole("button", { name: "Footnote 2", exact: true });
  await mark.hover();
  const score = page.getByTitle("Genius vote score: 12");
  assert.equal(await score.innerText(), "+12");
  assert.equal(await page.locator(".annotation-score").count(), 1);
  const first = await page.locator('[data-line="1"]').boundingBox();
  const last = await page.locator('[data-line="2"]').boundingBox();
  const rect = await mark.boundingBox();
  assert.ok(rect.x + rect.width <= first.x);
  assert.ok(
    Math.abs(rect.y + rect.height / 2 - (first.y + last.y + last.height) / 2) <
      1,
  );
  const blue = await page.locator(".spread").evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--link)";
    el.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  const styles = () =>
    page
      .locator(".mark,button.reference")
      .evaluateAll((nodes) =>
        nodes.map((el) => [
          getComputedStyle(el).color,
          getComputedStyle(el).textDecorationLine,
        ]),
      );
  const selected = [blue, "underline"],
    idle = [blue, "none"];
  assert.deepEqual(await styles(), [selected, idle, selected, idle]);
  await mark.click();
  await page
    .locator(".footnote-link[data-pinned=true] path[d]")
    .waitFor({ state: "attached" });
  assert.deepEqual(await styles(), [idle, selected, idle, selected]);
  assert.ok(
    await page
      .locator(".footnote-link path")
      .evaluate(
        (path) =>
          path.getBoundingClientRect().left >=
          document.querySelector(".lines").getBoundingClientRect().right - 1,
      ),
  );
});
