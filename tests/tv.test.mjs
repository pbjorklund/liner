import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

test("TV mode follows the player, browses notes independently and restores the window", async (t) => {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
  });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    window.calls = [];
    window.fullscreen = false;
    window.track = null;
    localStorage.setItem(
      'liner:"1"',
      Array.from(
        { length: 15 },
        (_, i) => "[00:" + String(i).padStart(2, "0") + "]Marker " + i,
      ).join("\n"),
    );
    function genius(args) {
      if (args.query) return [{ id: 1, title: "Studio", artist: "Reader" }];
      if (args.song)
        return [
          {
            id: 10,
            fragment: "Marker 3",
            body: "First note",
            votes: 42,
            state: "verified",
          },
          {
            id: 11,
            fragment: "Marker 8",
            body: "Second note. ".repeat(180),
            votes: -3,
            state: "accepted",
          },
          { id: 12, fragment: "Marker 12", body: "Last passage", votes: 0 },
        ];
      return null;
    }
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "tv_fullscreen") {
          const before = window.fullscreen;
          window.fullscreen = args.enabled;
          window.calls.push(args.enabled);
          return before;
        }
        if (cmd === "playback") return structuredClone(window.track);
        if (cmd === "has_token") return true;
        if (cmd === "genius") return genius(args);
        return null;
      },
    };
  });
  await page.goto(server.resolvedUrls.local[0]);
  const tv = page.getByRole("dialog", { name: "TV mode" });
  async function enter() {
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Enter TV mode" }).click();
    await tv.waitFor();
  }
  await enter();
  await tv.getByText("Waiting for any player", { exact: true }).waitFor();
  await page.evaluate(
    () =>
      (window.track = {
        id: "1",
        title: "Studio",
        artist: "Reader",
        album: "Collection",
        position: 100,
        duration: 15000,
        playing: false,
      }),
  );
  const current = tv.locator(".tv-lyrics [aria-current]");
  await current.filter({ hasText: "Marker 0" }).waitFor();
  const top = await tv.locator(".tv-lyrics").boundingBox();
  assert.ok(Math.abs((await current.boundingBox()).y - top.y) < 2);
  await page.evaluate(() => (window.track.position = 1100));
  await current.filter({ hasText: "Marker 1" }).waitFor();
  assert.equal(
    await tv.locator(".tv-lyrics").evaluate((el) => el.scrollTop),
    0,
  );
  await page.evaluate(() => (window.track.position = 3100));
  await tv.getByText("First note").waitFor();
  await current.filter({ hasText: "Marker 3" }).waitFor();
  const controls = tv.locator(".tv-notes header + nav");
  const next = controls.getByRole("button", { name: "Next" });
  const previous = controls.getByRole("button", { name: "Previous" });
  assert.ok(await previous.isDisabled());
  assert.ok(await controls.getByText(/Scroll note/).isVisible());
  assert.equal(await tv.locator("footer nav, footer button").count(), 0);
  assert.ok(await tv.locator("footer").getByRole("progressbar").isVisible());
  await next.focus();
  await page.keyboard.press("Enter");
  await tv.getByText("Pinned").waitFor();
  assert.ok(await next.evaluate((el) => document.activeElement === el));
  await next.click();
  assert.ok(await next.isDisabled());
  await previous.click();
  await controls.getByRole("button", { name: "Resume live" }).click();
  await tv.getByText("Live note").waitFor();
  const score = tv.locator(".annotation-score");
  const color = (locator) =>
    locator.evaluate((el) => getComputedStyle(el).color);
  assert.equal(await score.innerText(), "+42");
  assert.equal(await color(score), "rgb(152, 185, 138)");
  assert.equal(await tv.locator(".annotation-state").innerText(), "Verified");
  await page.evaluate(() => (window.track.position = 5100));
  await current.filter({ hasText: "Marker 5" }).waitFor();
  for (const [width, height] of [
    [1920, 1080],
    [1280, 720],
    [3840, 2160],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => {
      const box = document.querySelector(".tv-lyrics").getBoundingClientRect(),
        line = document
          .querySelector(".tv-lyrics [aria-current]")
          .getBoundingClientRect();
      return (
        Math.abs(line.top + line.height / 2 - box.top - box.height / 4) < 2 &&
        Math.abs(
          document.querySelector(".tv-notes header").getBoundingClientRect()
            .top +
            document.querySelector(".tv-notes header").offsetHeight / 2 -
            box.top -
            box.height / 4,
        ) < 2
      );
    });
    assert.equal(
      await tv.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          el.scrollHeight <= el.clientHeight,
      ),
      true,
    );
    assert.ok(
      await current.evaluate(
        (el) => parseFloat(getComputedStyle(el).fontSize) >= innerWidth * 0.024,
      ),
    );
  }
  // Sample the position on animation frames, independently of polling latency.
  const movement = await page.evaluate(async () => {
    const pane = document.querySelector(".tv-lyrics");
    const start = pane.scrollTop;
    window.track.position = 6100;
    const samples = new Set();
    const deadline = performance.now() + 2000;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      if (pane.scrollTop !== start) samples.add(pane.scrollTop);
      const line = pane.querySelector("[aria-current]");
      if (line.textContent !== "Marker 6") continue;
      const box = pane.getBoundingClientRect(),
        r = line.getBoundingClientRect();
      if (Math.abs(r.y + r.height / 2 - box.y - box.height / 4) < 1) break;
    }
    return samples.size;
  });
  assert.ok(movement > 1, "Expected intermediate lyric scroll positions");
  const coverTop = (await tv.locator(".tv-track").boundingBox()).y;
  await page.keyboard.press("ArrowRight");
  await tv.getByText("Pinned").waitFor();
  const body = tv.locator(".annotation-body");
  assert.equal(await score.innerText(), "−3");
  assert.equal(await color(score), "rgb(230, 139, 120)");
  assert.equal(await tv.locator(".annotation-state").innerText(), "Accepted");
  assert.equal(await color(body), await color(tv));
  await page.keyboard.press("ArrowRight");
  await tv.getByText("Last passage").waitFor();
  for (const [width, height] of [
    [1280, 720],
    [375, 720],
    [3840, 2160],
  ]) {
    await page.setViewportSize({ width, height });
    const area = await controls.boundingBox();
    const heading = await tv.locator(".tv-notes header").boundingBox();
    const text = await tv.locator(".tv-text").boundingBox();
    assert.ok(area.y >= heading.y + heading.height - 1);
    assert.ok(area.y + area.height <= text.y + 1 && text.height > 15);
    assert.ok(
      await controls.evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
  }
  assert.equal(await score.innerText(), "0");
  assert.equal(await color(score), "rgb(183, 183, 195)");
  assert.equal(await tv.locator(".annotation-state").count(), 0);
  await page.keyboard.press("ArrowLeft");
  await tv.getByText("Accepted").waitFor();
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(
    () => document.querySelector(".tv-text").scrollTop > 0,
  );
  assert.equal((await tv.locator(".tv-track").boundingBox()).y, coverTop);
  await page.keyboard.press("Enter");
  await tv.getByText("First note").waitFor();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => (window.track.position = 8200));
  await current.filter({ hasText: "Marker 8" }).waitFor();
  assert.equal(
    await tv
      .locator(".tv-notes")
      .evaluate((el) => getComputedStyle(el).animationName),
    "none",
  );
  const pane = await tv.locator(".tv-lyrics").boundingBox(),
    line = await current.boundingBox();
  assert.ok(Math.abs(line.y + line.height / 2 - pane.y - pane.height / 4) < 2);
  await tv.getByText("Live note").waitFor();
  assert.equal(await color(body), await color(tv));
  await page.evaluate(() => (window.track.position = 9100));
  await tv.getByText("Last note").waitFor();
  assert.equal(await color(body), "rgb(183, 183, 195)");
  await page.evaluate(() => (window.track.position = 8200));
  await tv.getByText("Live note").waitFor();
  await page.keyboard.press("ArrowLeft");
  await tv.getByText("First note").waitFor();
  assert.equal(await current.innerText(), "Marker 8");
  await page.evaluate(() => (window.track.position = 100));
  await current.filter({ hasText: "Marker 0" }).waitFor();
  assert.equal(
    await tv.locator(".tv-lyrics").evaluate((el) => el.scrollTop),
    0,
  );
  await page.keyboard.press("Escape");
  await tv.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.calls), [true, false]);
  await page.evaluate(() => (window.fullscreen = true));
  await enter();
  await page.evaluate(
    () => (window.track = { ...window.track, id: "2", title: "Another track" }),
  );
  await tv.getByRole("heading", { name: "Another track" }).waitFor();
  await tv.getByRole("button", { name: "Exit TV mode" }).click();
  await tv.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.fullscreen), true);
});
